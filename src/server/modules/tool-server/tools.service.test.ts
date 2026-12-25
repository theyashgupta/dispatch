import test from "node:test";
import assert from "node:assert/strict";
import { capabilities } from "./tools.service.js";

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
