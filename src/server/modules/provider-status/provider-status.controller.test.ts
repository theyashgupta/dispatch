import assert from "node:assert/strict";
import { test } from "node:test";
import { providersRouter } from "./provider-status.controller.js";
import { codexProbe, lookupProvider } from "../providers/index.js";

test("GET /providers sends only public fields", async (t) => {
  const ids = ["claude", "codex"];
  const status = { state: "ready", version: null, tested: false };
  for (const id of ids)
    t.mock.method(lookupProvider(id), "detect", () =>
      Promise.resolve({
        ...status,
        email: "private",
        usage: {},
        orphanGroup: 42,
      }),
    );
  const result = await new Promise((resolve, reject) =>
    providersRouter(
      { method: "GET", url: "/providers", headers: {} } as never,
      { json: resolve } as never,
      reject,
    ),
  );
  assert.deepEqual(
    result,
    ids.map((id) => ({ id, label: lookupProvider(id).label, ...status })),
  );
});

function request(method: "GET" | "POST", body?: unknown) {
  const url = "/providers/codex/" + (method === "GET" ? "account" : "recheck");
  return new Promise((resolve, reject) =>
    providersRouter(
      { method, url, headers: {}, body } as never,
      {
        json: (value: unknown) => resolve(JSON.parse(JSON.stringify(value))),
      } as never,
      (error) =>
        reject(error instanceof Error ? error : new Error("Missing route")),
    ),
  );
}

for (const state of [
  "ready",
  "not-installed",
  "too-old",
  "not-logged-in",
  "error",
] as const) {
  test("Codex account exposes only public fields for " + state, async (t) => {
    const weekly = {
      usedPercent: 100,
      resetsAt: 1800000000,
      windowDurationMins: 10080,
    };
    const privateFields = {
      userId: "private-id",
      email: "someone@example.org",
    };
    t.mock.method(codexProbe, "snapshot", () =>
      Promise.resolve({
        status: {
          state,
          version: null,
          failure: { kind: "auth", message: "private failure" },
          ...privateFields,
        },
        identity: { ...privateFields, subscriptionType: "plus" },
        usage: {
          weekly: { ...weekly, ...privateFields },
          atLimit: null,
          ...privateFields,
        },
      }),
    );
    const expected = {
      state,
      version: null,
      failureKind: "auth",
      ...(state === "ready" && {
        maskedEmail: "so***@example.org",
        plan: "plus",
        usage: { weekly, atLimit: null },
      }),
    };
    assert.deepEqual(await request("GET"), expected);
    assert.deepEqual(await request("POST"), expected);
  });
}

test("POST ignores provider, command and path in the body", async (t) => {
  const snapshot = t.mock.method(codexProbe, "snapshot", () =>
    Promise.resolve({
      status: { state: "not-installed", version: null },
    }),
  );
  assert.deepEqual(
    await request("POST", {
      provider: "claude",
      root: "private",
      command: ["private"],
    }),
    { state: "not-installed", version: null },
  );
  assert.deepEqual(
    snapshot.mock.calls.map((c) => c.arguments),
    [[true]],
  );
});

test("GET /providers/models isolates a failed catalog and exposes only model fields", async (t) => {
  for (const id of ["claude", "codex"]) {
    const provider = lookupProvider(id);
    t.mock.method(provider, "detect", () =>
      Promise.resolve({ state: "ready" }),
    );
    t.mock.method(provider, "models", () =>
      id === "claude"
        ? Promise.reject(new Error("private"))
        : Promise.resolve([
            {
              value: "m",
              label: "M",
              efforts: ["fast"],
              defaultEffort: "fast",
              private: true,
            },
          ]),
    );
  }
  const result = await new Promise((resolve, reject) =>
    providersRouter(
      { method: "GET", url: "/providers/models", headers: {} } as never,
      { json: resolve } as never,
      () => reject(new Error("Missing route")),
    ),
  );
  assert.deepEqual(result, [
    { id: "claude", label: "Claude", state: "error", models: [] },
    {
      id: "codex",
      label: "Codex",
      state: "ready",
      models: [
        { value: "m", label: "M", efforts: ["fast"], defaultEffort: "fast" },
      ],
    },
  ]);
});
