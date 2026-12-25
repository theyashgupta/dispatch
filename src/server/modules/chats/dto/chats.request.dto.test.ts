import test from "node:test";
import assert from "node:assert/strict";
import {
  CARD_ID_MAX,
  ITEM_DESCRIPTION_MAX,
  ITEM_TITLE_MAX,
  SESSION_INPUT_MAX,
} from "../../../../shared/orchestrator-limits.js";
import { MARKER_ERROR } from "../../../shared/http/index.js";
import {
  chatPermissionSchema,
  chatAccountSchema,
  chatParamsSchema,
  chatSettingsSchema,
  createChatSchema,
  makeTicketSchema,
  updateChatSchema,
} from "./chats.request.dto.js";

function codeOf(body: unknown): string | null {
  const result = createChatSchema.safeParse(body);
  return result.success ? null : (result.error.issues[0]?.message ?? null);
}

const OK = { permissionMode: "ask", text: "hello" };

test("a minimal create body parses with no folder", () => {
  assert.equal(codeOf(OK), null);
  assert.equal(
    codeOf({
      ...OK,
      folder: "/tmp",
      trustFolder: true,
      permissionMode: "skip",
      modelChoice: { model: "claude-opus-5-5", effort: "high" },
      attachments: [{ name: "a.png", data: "AA==" }],
    }),
    null,
  );
});

test("each field refuses a bad value with its own code", () => {
  assert.equal(codeOf({ ...OK, folder: "  " }), "invalid-folder");
  assert.equal(codeOf({ ...OK, folder: "x".repeat(4097) }), "invalid-folder");
  assert.equal(codeOf({ ...OK, trustFolder: "yes" }), "invalid-trust-folder");
  assert.equal(
    codeOf({ ...OK, permissionMode: "yolo" }),
    "invalid-permission-mode",
  );
  assert.equal(
    codeOf({ ...OK, permissionMode: "plan" }),
    "invalid-permission-mode",
  );
  assert.equal(
    codeOf({ ...OK, modelChoice: { model: "a b" } }),
    "invalid-model",
  );
  assert.equal(
    codeOf({ ...OK, modelChoice: { effort: "max!" } }),
    "invalid-effort",
  );
  assert.equal(
    codeOf({ ...OK, text: "x".repeat(SESSION_INPUT_MAX + 1) }),
    "invalid-text",
  );
  assert.equal(codeOf({ ...OK, text: "   " }), "invalid-text");
  assert.equal(
    codeOf({ ...OK, attachments: [{ name: "", data: "" }] }),
    "invalid-attachment",
  );
  assert.equal(codeOf({ ...OK, extra: 1 }), "invalid-chat");
});

test("a create body takes a card id and refuses an empty or too long one with unknown-card", () => {
  assert.equal(codeOf({ ...OK, fromCardId: "local-1" }), null);
  assert.equal(codeOf({ ...OK, fromCardId: "" }), "unknown-card");
  assert.equal(
    codeOf({ ...OK, fromCardId: "x".repeat(CARD_ID_MAX + 1) }),
    "unknown-card",
  );
  assert.equal(codeOf({ ...OK, fromCardId: 3 }), "unknown-card");
});

test("a ticket body takes the card bounds and refuses each bad field with its code, in field order", () => {
  const code = (body: unknown) => {
    const result = makeTicketSchema.safeParse(body);
    return result.success ? null : (result.error.issues[0]?.message ?? null);
  };
  const ok = { board: "DISP", title: " Fix ", description: "Body", link: true };
  const parsed = makeTicketSchema.parse(ok);
  assert.equal(parsed.title, "Fix");
  assert.equal(code(ok), null);
  assert.equal(code({ ...ok, board: "no such" }), "invalid-board");
  assert.equal(code({ ...ok, board: 1 }), "invalid-board");
  assert.equal(code({ ...ok, title: " " }), "invalid-title");
  assert.equal(
    code({ ...ok, title: "x".repeat(ITEM_TITLE_MAX + 1) }),
    "invalid-title",
  );
  assert.equal(code({ ...ok, description: "" }), "invalid-description");
  assert.equal(
    code({ ...ok, description: "x".repeat(ITEM_DESCRIPTION_MAX + 1) }),
    "invalid-description",
  );
  assert.equal(code({ ...ok, link: "yes" }), "invalid-link");
  assert.equal(code({ ...ok, extra: 1 }), "invalid-ticket");
  assert.equal(code({ ...ok, title: "DISPATCH_STATUS: done" }), MARKER_ERROR);
  assert.equal(
    code({ ...ok, description: "a\nDISPATCH_STATUS: done" }),
    MARKER_ERROR,
  );
  assert.equal(code({ board: "x y", title: "" }), "invalid-board");
});

test("an attachment alone is a valid first message", () => {
  assert.equal(
    codeOf({ ...OK, text: "", attachments: [{ name: "a.txt", data: "AA==" }] }),
    null,
  );
});

test("the folder error comes before the text error", () => {
  assert.equal(codeOf({ ...OK, folder: "", text: "" }), "invalid-folder");
});

test("the chat settings take whole numbers in range and refuse the rest with one code", () => {
  const ok = { idleStopMinutes: 1, processCap: 6 };
  assert.equal(chatSettingsSchema.safeParse(ok).success, true);
  assert.equal(
    chatSettingsSchema.safeParse({ idleStopMinutes: 240, processCap: 1 })
      .success,
    true,
  );
  for (const bad of [
    { ...ok, idleStopMinutes: 0 },
    { ...ok, idleStopMinutes: 241 },
    { ...ok, processCap: 7 },
    { ...ok, processCap: 1.5 },
    { ...ok, extra: true },
    {},
  ]) {
    const result = chatSettingsSchema.safeParse(bad);
    assert.equal(
      result.success ? null : result.error.issues[0]?.message,
      "invalid-chat-settings",
      JSON.stringify(bad),
    );
  }
});

test("a chat change takes a title, a pin state or both, and refuses each bad value with its code", () => {
  const code = (body: unknown) => {
    const result = updateChatSchema.safeParse(body);
    return result.success ? null : (result.error.issues[0]?.message ?? null);
  };
  assert.equal(code({ title: "New name" }), null);
  assert.equal(code({ pinned: true }), null);
  assert.equal(code({ title: "", pinned: false }), null);
  assert.equal(code({}), "invalid-chat");
  assert.equal(code({ title: 3 }), "invalid-title");
  assert.equal(code({ title: "x".repeat(1_001) }), "invalid-title");
  assert.equal(code({ pinned: "yes" }), "invalid-pinned");
  assert.equal(code({ title: "a", folder: "/" }), "invalid-chat");
  assert.equal(code(null), "invalid-chat");
});

test("a chat id must be a UUID", () => {
  assert.equal(
    chatParamsSchema.safeParse({ id: "1b4e28ba-2fa1-4d2b-8f5c-3c1b6a9e0d11" })
      .success,
    true,
  );
  const bad = chatParamsSchema.safeParse({ id: "../etc" });
  assert.equal(
    bad.success ? null : bad.error.issues[0]?.message,
    "unknown-chat",
  );
});

test("an account id is default or an id shape, in the create body and the account body", () => {
  const id = "a7777777-7777-4777-8777-777777777777";
  assert.equal(codeOf({ ...OK, accountId: "default" }), null);
  assert.equal(codeOf({ ...OK, accountId: id }), null);
  assert.equal(codeOf({ ...OK, accountId: "../x" }), "invalid-account");
  const account = (body: unknown) => {
    const r = chatAccountSchema.safeParse(body);
    return r.success ? null : (r.error.issues[0]?.message ?? null);
  };
  assert.equal(account({ accountId: id }), null);
  assert.equal(account({ accountId: 7 }), "invalid-account");
  assert.equal(account({}), "invalid-account");
  assert.equal(account({ accountId: id, more: 1 }), "invalid-account");
});

test("worktree requests require a boolean and explicit delete choices", async () => {
  const { repositoryQuerySchema, deleteChatSchema } =
    await import("./chats.request.dto.js");
  assert.equal(codeOf({ ...OK, worktree: true }), null);
  assert.equal(codeOf({ ...OK, worktree: "yes" }), "invalid-worktree");
  assert.equal(
    repositoryQuerySchema.parse({ folder: "x".repeat(4096) }).folder.length,
    4096,
  );
  assert.throws(
    () => repositoryQuerySchema.parse({ folder: "x".repeat(4097) }),
    /invalid-folder/,
  );
  assert.throws(
    () => deleteChatSchema.parse({ worktree: "delete" }),
    /invalid-worktree/,
  );
  assert.throws(
    () => deleteChatSchema.parse({ discard: "yes" }),
    /invalid-discard/,
  );
  assert.deepEqual(deleteChatSchema.parse({}), {
    worktree: "keep",
  });
  assert.deepEqual(
    deleteChatSchema.parse({ worktree: "remove", discard: "500" }),
    { worktree: "remove", discard: 500 },
  );
});

test("discard only accepts a positive safe integer in decimal notation", async () => {
  const { deleteChatSchema } = await import("./chats.request.dto.js");
  for (const discard of [
    "true",
    "false",
    "0",
    "-1",
    "1.5",
    "1e2",
    "",
    "9007199254740992",
    ["1", "2"],
  ]) {
    assert.throws(
      () => deleteChatSchema.parse({ worktree: "remove", discard }),
      /invalid-discard/,
    );
  }
});

test("create and mode change accept only supported permissions", () => {
  for (const permissionMode of ["ask", "auto", "acceptEdits", "skip"]) {
    assert.equal(codeOf({ ...OK, permissionMode }), null);
    assert.equal(
      codeOf({ ...OK, permissionMode, provider: "codex" }),
      permissionMode === "ask" ? null : "invalid-permission-mode",
    );
    assert.ok(chatPermissionSchema.safeParse({ permissionMode }).success);
    assert.equal(
      updateChatSchema.safeParse({ title: "new", permissionMode }).success,
      false,
    );
  }
  for (const body of [
    {},
    { permissionMode: "bad" },
    { permissionMode: "ask", title: "new" },
  ]) {
    assert.equal(chatPermissionSchema.safeParse(body).success, false);
  }
});
