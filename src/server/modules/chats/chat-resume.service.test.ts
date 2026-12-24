import assert from "node:assert/strict";
import test from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";

void test("a refused Codex send preserves the thread when the log is missing", async (t) => {
  const env = isolateEnv();
  t.after(() => env.cleanup());
  const { fakeBoardRepository, fakeChatTable } =
    await import("../../test-support/fake-board-repository.js");
  const { setBoardRepository } =
    await import("../../store/board-repository.js");
  const { UnknownProviderError } = await import("../providers/index.js");
  const { chatRecord, sendChatInput } =
    await import("./chat-stream.service.js");
  const table = fakeChatTable();
  setBoardRepository(
    fakeBoardRepository({ ...table, getCard: () => undefined }),
  );
  const id = "1b4e28ba-2fa1-4d2b-8f5c-000000000001";
  const thread = "01950c5a-49b8-73d2-8c4d-f7b3b682bffe";
  const at = "2026-01-01T00:00:00Z";
  table.rows.set(id, {
    id,
    title: "chat",
    folder: env.root,
    scratch: true,
    permissionMode: "ask",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: at,
    updatedAt: at,
    lastMessageAt: at,
    provider: "codex",
    claudeSessionId: thread,
  });
  await assert.rejects(sendChatInput(id, "continue", []), UnknownProviderError);
  assert.equal(chatRecord(id)?.claudeSessionId, thread);
  assert.equal(chatRecord(id)?.resumeLost, undefined);
  assert.equal(table.writes.length, 0);
});
