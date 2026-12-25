import test from "node:test";
import assert from "node:assert/strict";
import { callTool, capabilities } from "./tools.service.js";

test("only ready providers contribute models, even if another probe fails", async () => {
  const result = await capabilities(["a", "b", "c"], (id) => ({
    detect: () =>
      id === "c"
        ? Promise.reject(new Error("unavailable"))
        : Promise.resolve({ state: id === "a" ? "ready" : "error" }),
    models: () => Promise.resolve([{ value: "m" }]),
  }));
  assert.deepEqual(result, [{ id: "a", models: [{ value: "m" }] }]);
});

test("history uses the supplied reader for the authenticated chat", async () => {
  const text = await callTool("read_history", "a", (id) =>
    Promise.resolve("history for " + id),
  );
  assert.equal(text, "history for a");
});

test("history masks bare secrets from the reader", async () => {
  const text = await callTool("read_history", "a", () =>
    Promise.resolve("value " + "Az9k".repeat(8)),
  );
  assert.equal(text, "value [masked]");
});
