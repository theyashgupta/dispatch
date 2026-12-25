import test from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../../test-support/fake-board-repository.js";
const env = isolateEnv();
test.after(() => env.cleanup());
const { setBoardRepository } =
  await import("../../../store/board-repository.js");
const { openBoardDb } = await import("../../../store/board-db.js");
const { listAttachments, saveAttachments } =
  await import("./chat-attachments.repository.js");
test("same upload reuses an opaque reference only inside its session", () => {
  const db = openBoardDb();
  setBoardRepository(fakeBoardRepository({ messageQueue: () => db.queue }));
  const item = {
    id: "one",
    name: "one",
    kind: "text" as const,
    mime: "text/plain",
    size: 5,
    sha256: "digest",
    path: "/work/.dispatch-uploads/one",
  };
  saveAttachments("a", "owner", [item]);
  saveAttachments("a", "owner", [{ ...item, id: "two" }]);
  assert.deepEqual(
    listAttachments("a").map((row) => row.id),
    ["one"],
  );
  assert.deepEqual(listAttachments("b"), []);
});
