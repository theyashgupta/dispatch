import assert from "node:assert/strict";
import { test } from "node:test";
import { postStreamInterrupt } from "./stream-api.js";

test("Stop sends the hold and card session together and leaves terminal Stop alone", async (t) => {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    const body = init.body;
    assert.equal(typeof body, "string");
    if (typeof body === "string") bodies.push(JSON.parse(body));
    return Promise.resolve(Response.json({ stopped: true, restoreText: null }));
  });
  await postStreamInterrupt("card", "session", "hold");
  await postStreamInterrupt({ reviewId: "review" }, "review:review", "hold");
  await postStreamInterrupt("card", "terminal");
  assert.deepEqual(bodies, [
    { sessionId: "session", holdId: "hold" },
    { holdId: "hold" },
    { sessionId: "terminal" },
  ]);
});
