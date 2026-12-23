import assert from "node:assert/strict";
import { test } from "node:test";
import { providersRouter } from "./provider-status.controller.js";
import { lookupProvider } from "../providers/index.js";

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
