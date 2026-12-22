import assert from "node:assert/strict";
import test from "node:test";
import { fakeBoardRepository } from "../../../test-support/fake-board-repository.js";
import { isolateEnv } from "../../../test-support/fixtures.js";

isolateEnv();
const { setBoardRepository } =
  await import("../../../store/board-repository.js");
const { recordTurnStarted } = await import("./index.js");

test("turn starts are written to the reporting session", async (t) => {
  const { store: previous } = await import("../../../store/board.store.js");
  t.after(() => setBoardRepository(previous));
  const write = t.mock.fn(() => Promise.resolve());
  setBoardRepository(fakeBoardRepository({ setTurnStarted: write }));
  const start = "2026-01-01T00:00:00.000Z";
  await recordTurnStarted({ cardId: "card", sessionId: "session" }, start);
  assert.deepEqual(write.mock.calls[0].arguments, ["card", "session", start]);
});
