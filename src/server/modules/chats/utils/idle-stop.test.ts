import test from "node:test";
import assert from "node:assert/strict";
import { idleChatsToStop, oldestIdleChat } from "./idle-stop.js";

const MIN = 60_000;

test("only a chat idle for the full time stops, the oldest first", () => {
  const live = [
    { id: "new", busy: false, idleSince: 9 * MIN },
    { id: "old", busy: false, idleSince: 0 },
    { id: "mid", busy: false, idleSince: 1 * MIN },
  ];
  assert.deepEqual(idleChatsToStop(live, 11 * MIN, 10 * MIN), ["old", "mid"]);
});

test("a busy chat never stops, however long ago it was active", () => {
  assert.deepEqual(
    idleChatsToStop([{ id: "a", busy: true, idleSince: 0 }], 100 * MIN, MIN),
    [],
  );
});

test("the oldest idle chat skips busy chats, and is undefined when all are busy", () => {
  const live = [
    { id: "busy", busy: true, idleSince: 0 },
    { id: "idle", busy: false, idleSince: 5 },
  ];
  assert.equal(oldestIdleChat(live), "idle");
  assert.equal(oldestIdleChat([live[0]]), undefined);
});
