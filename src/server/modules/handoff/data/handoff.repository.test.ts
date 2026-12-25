import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../../test-support/fixtures.js";
const env = isolateEnv();
after(() => env.cleanup());
const { readHandoff, writeHandoff } = await import("./handoff.repository.js");
test("private atomic replacement validates file names and native ownership", () => {
  const dir = path.join(env.dispatchDir, "handoff");
  const file = path.join(dir, "chat.json");
  const state = {
    segments: [
      {
        provider: "claude" as const,
        nativeId: "a",
        start: 0,
        lastDelivered: { a: "row" },
      },
    ],
    deliveries: [],
  };
  for (const id of ["../chat", "a/b", "", "."])
    assert.throws(() => writeHandoff(id, state));
  writeHandoff("chat", state);
  const ino = fs.statSync(file).ino;
  writeHandoff("chat", state);
  assert.notEqual(fs.statSync(file).ino, ino);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir), ["chat.json"]);
  assert.deepEqual(readHandoff("chat"), state);
  assert.throws(() =>
    writeHandoff("chat", {
      ...state,
      deliveries: [{ nativeId: "foreign", status: "pending" }],
    }),
  );
  assert.throws(() =>
    writeHandoff("chat", {
      ...state,
      segments: [
        ...state.segments,
        { ...state.segments[0], start: 2 },
        state.segments[0],
      ],
    }),
  );
  assert.throws(() =>
    writeHandoff("chat", {
      ...state,
      segments: [{ ...state.segments[0], lastDelivered: { other: "row" } }],
    }),
  );
  fs.writeFileSync(
    file,
    JSON.stringify({
      ...state,
      segments: [{ ...state.segments[0], nativeId: "../a" }],
    }),
  );
  assert.throws(() => readHandoff("chat"));
});

test("a missing stable row id survives storage separately from a pending segment", () => {
  const state = {
    segments: [
      {
        provider: "claude" as const,
        nativeId: "a",
        start: 0,
        lastDelivered: null,
      },
      {
        provider: "claude" as const,
        nativeId: "b",
        start: 0,
        lastDelivered: { a: null },
      },
    ],
    deliveries: [{ nativeId: "b", status: "delivered" as const }],
  };
  writeHandoff("no-cursor", state);
  assert.deepEqual(readHandoff("no-cursor"), state);
});
