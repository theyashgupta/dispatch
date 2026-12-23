import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Router } from "express";
import { isolateEnv } from "../test-support/fixtures.js";
import { fakeBoardRepository } from "../test-support/fake-board-repository.js";

const env = isolateEnv();
after(() => env.cleanup());
const { setBoardRepository } = await import("../store/board-repository.js");
const { setOrchestrationConfig } = await import("../shared/config/index.js");
setOrchestrationConfig({ linearApiKey: "", port: 4700 });
const { apiRouter } = await import("./index.js");
const { remoteAuthRouter } = await import("./remote-auth-gate.js");
const { httpErrorHandler } = await import("../shared/http/index.js");
setBoardRepository(
  fakeBoardRepository({
    getCard: () => undefined,
    listCards: () => [],
    listChats: () => [],
    sessionsWithTmux: () => [],
  }),
);
const router = Router();
router.use(remoteAuthRouter);
router.use("/api", apiRouter);
router.use(httpErrorHandler);

function call(method: string, route: string, body?: unknown, origin?: string) {
  const url = "/api" + route;
  return new Promise<{ status: number; data: unknown }>((resolve, reject) => {
    let status = 200;
    const response = {
      status(code: number) {
        status = code;
        return this;
      },
      json(data: unknown) {
        resolve({ status, data });
      },
    };
    router(
      {
        method,
        url,
        path: url,
        headers: { host: "localhost", origin },
        query: {},
        body,
      } as never,
      response as never,
      (error) =>
        reject(
          error instanceof Error ? error : new Error("No route for " + url),
        ),
    );
  });
}

test("a cross-origin POST cannot reach the Codex recheck", async () => {
  assert.equal(
    (
      await call(
        "POST",
        "/providers/codex/recheck",
        {},
        "https://other.example",
      )
    ).status,
    401,
  );
});

test("GET accounts holds only the default Claude login in an empty registry", async () => {
  const { status, data } = await call("GET", "/accounts");
  assert.equal(status, 200);
  assert.deepEqual(
    (data as { accounts: { id: string }[] }).accounts.map((a) => a.id),
    ["default"],
  );
});

const pick = { accountId: "codex" };
const review = "/pr-reviews/example__demo__1";
const cases: [string, string, unknown][] = [
  ["PUT", "/accounts/active", { id: "codex" }],
  ["PUT", "/accounts/codex/label", { label: null }],
  ["DELETE", "/accounts/codex", undefined],
  ["POST", "/accounts/login", pick],
  ["POST", "/accounts/codex/usage/refresh", undefined],
  ["PUT", "/accounts/chain/order", { order: ["default", "codex"] }],
  ["POST", "/cards/TEST-1/start", pick],
  ["POST", "/cards/TEST-1/session/account", pick],
  [
    "POST",
    "/cards/group",
    { ...pick, title: "Example", memberIds: ["TEST-1", "TEST-2"] },
  ],
  ["POST", "/chats", { ...pick, permissionMode: "ask", text: "Example" }],
  ["POST", "/chats/11111111-1111-4111-8111-111111111111/account", pick],
  [
    "POST",
    "/pr-reviews",
    {
      ...pick,
      owner: "example",
      repo: "demo",
      number: 1,
      playbook: "review",
      model: "claude-opus-5-5",
      effort: "high",
      capUsd: 3,
    },
  ],
  ...["account", "run-again", "re-review"].map(
    (action): [string, string, unknown] => [
      "POST",
      review + "/" + action,
      pick,
    ],
  ),
  [
    "PUT",
    "/boards/TEST/policy",
    {
      defaultAccountId: "codex",
      concurrencyCap: 2,
      loopModel: null,
      handoffPercent: 40,
      handoffHardPercent: 70,
      usageLimit: "stop",
      budgetPerGroup: null,
      supervisor: "off",
    },
  ],
];
for (const [method, path, body] of cases)
  test(method + " " + path + " refuses codex", async () => {
    const result = await call(method, path, body);
    assert.equal(result.status, 400, JSON.stringify(result.data));
    assert.match(
      JSON.stringify(result.data),
      /invalid-id|invalid-order|invalid-account|invalid review|invalid-defaultAccountId/,
    );
  });
