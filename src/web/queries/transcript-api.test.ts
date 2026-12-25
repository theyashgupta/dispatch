import assert from "node:assert/strict";
import test from "node:test";
import { postSessionInput } from "./transcript-api.js";

test("the same delivery and message id reach each input route", async (t) => {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", (_url: unknown, init: RequestInit) => {
    const body = init.body;
    assert.equal(typeof body, "string");
    if (typeof body === "string") bodies.push(JSON.parse(body));
    return Promise.resolve(Response.json({ result: "sending" }));
  });
  for (const owner of ["card", { reviewId: "r" }, { chatId: "c" }]) {
    for (const delivery of ["steer", "queue"] as const) {
      await postSessionInput(owner, "focus", [], undefined, "id", delivery);
      assert.deepEqual(bodies.pop(), { text: "focus", id: "id", delivery });
    }
  }
});
