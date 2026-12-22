import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatSummary } from "../../../../shared/chats.js";
import {
  chatFolderText,
  createChatRequest,
  folderChoices,
  folderLabel,
  homeAccountId,
  homeModelState,
  homeSendHeld,
  PERMISSION_LABELS,
  SCRATCH_FOLDER_LABEL,
  shortFolderName,
  TRUST_FOLDER_TITLE,
  trustFolderBody,
  untrustedFolder,
} from "./chat-home.js";

function chat(
  folder: string,
  scratch: boolean,
  lastMessageAt: string,
): ChatSummary {
  return {
    id: folder,
    title: folder,
    folder,
    scratch,
    state: "idle",
    lastMessageAt,
  };
}

test("shortFolderName keeps the final segment and handles root and empty paths", () => {
  assert.equal(shortFolderName("/data/chats/123/app"), "app");
  assert.equal(shortFolderName("/code/my app"), "my app");
  assert.equal(shortFolderName("/code/app/"), "app");
  assert.equal(shortFolderName("/"), "/");
  assert.equal(shortFolderName(""), "");
});

test("folderLabel names the scratch folder or the last path segment", () => {
  assert.equal(folderLabel(null), SCRATCH_FOLDER_LABEL);
  assert.equal(folderLabel("/Users/me/code/dispatch/"), "dispatch");
  assert.equal(folderLabel("/"), "/");
});

test("chatFolderText shows the scratch label for a scratch chat, else the path", () => {
  assert.equal(
    chatFolderText({ folder: "/data/chats/1", scratch: true }),
    SCRATCH_FOLDER_LABEL,
  );
  assert.equal(
    chatFolderText({ folder: "/code/app", scratch: false }),
    "/code/app",
  );
});

test("PERMISSION_LABELS names both modes", () => {
  assert.deepEqual(PERMISSION_LABELS, {
    ask: "Ask before edits",
    skip: "Skip permission prompts",
  });
});

test("folderChoices lists workspaces, then recent picked folders newest first, without scratch or repeats", () => {
  const chats = [
    chat("/code/a", false, "2026-01-01T00:00:00Z"),
    chat("/code/b", false, "2026-01-03T00:00:00Z"),
    chat("/data/chats/x", true, "2026-01-04T00:00:00Z"),
    chat("/code/a", false, "2026-01-02T00:00:00Z"),
    chat("/ws/one", false, "2026-01-05T00:00:00Z"),
  ];
  assert.deepEqual(
    folderChoices(["/ws/one", "/ws/two", "/ws/one"], chats, null),
    {
      workspaces: ["/ws/one", "/ws/two"],
      recent: ["/code/b", "/code/a"],
    },
  );
});

test("folderChoices keeps at most five recent folders", () => {
  const chats = Array.from({ length: 8 }, (_, i) =>
    chat(`/code/${i}`, false, `2026-01-0${i + 1}T00:00:00Z`),
  );
  assert.equal(folderChoices([], chats, null).recent.length, 5);
});

test("folderChoices puts a browsed folder first in the recent list, once", () => {
  const chats = [chat("/code/a", false, "2026-01-01T00:00:00Z")];
  assert.deepEqual(folderChoices(["/ws"], chats, "/code/new").recent, [
    "/code/new",
    "/code/a",
  ]);
  assert.deepEqual(folderChoices(["/ws"], chats, "/code/a").recent, [
    "/code/a",
  ]);
  assert.deepEqual(folderChoices(["/ws"], [], "/ws").recent, []);
});

test("homeModelState offers the Settings models and is never busy", () => {
  const state = homeModelState({ model: "claude-opus-5-5", effort: "high" });
  assert.equal(state.model, "claude-opus-5-5");
  assert.equal(state.effort, "high");
  assert.equal(state.busy, false);
  assert.ok(state.options.length > 0);
  assert.equal(homeModelState({}).model, null);
});

test("createChatRequest sends the card of a chat about a ticket, and no card otherwise", () => {
  const base = {
    text: "hi",
    attachments: [],
    folder: null,
    permissionMode: "ask" as const,
    modelChoice: {},
  };
  assert.deepEqual(createChatRequest({ ...base, fromCardId: "card-1" }), {
    text: "hi",
    fromCardId: "card-1",
    permissionMode: "ask",
  });
  assert.equal(
    "fromCardId" in createChatRequest({ ...base, fromCardId: null }),
    false,
  );
});

test("createChatRequest leaves out the scratch folder, an empty model choice and no attachments", () => {
  assert.deepEqual(
    createChatRequest({
      text: "hi",
      attachments: [],
      folder: null,
      permissionMode: "ask",
      modelChoice: {},
    }),
    { text: "hi", permissionMode: "ask" },
  );
  assert.deepEqual(
    createChatRequest({
      text: "hi",
      attachments: [{ name: "a.png", data: "AA==" }],
      folder: "/code/a",
      permissionMode: "skip",
      modelChoice: { effort: "low" },
    }),
    {
      text: "hi",
      permissionMode: "skip",
      folder: "/code/a",
      modelChoice: { effort: "low" },
      attachments: [{ name: "a.png", data: "AA==" }],
    },
  );
});

test("createChatRequest sends the trust flag only with a picked folder", () => {
  const base = {
    text: "hi",
    attachments: [],
    permissionMode: "ask" as const,
    modelChoice: {},
    trustFolder: true,
  };
  assert.deepEqual(createChatRequest({ ...base, folder: "/code/a" }), {
    text: "hi",
    permissionMode: "ask",
    folder: "/code/a",
    trustFolder: true,
  });
  assert.deepEqual(createChatRequest({ ...base, folder: null }), {
    text: "hi",
    permissionMode: "ask",
  });
});

test("untrustedFolder answers the folder of a trust refusal only", () => {
  assert.equal(
    untrustedFolder({ ok: false, error: "folder-untrusted", folder: "/w/a" }),
    "/w/a",
  );
  assert.equal(untrustedFolder({ ok: false, error: "folder-untrusted" }), null);
  assert.equal(
    untrustedFolder({ ok: false, error: "chat-cap-reached", folder: "/w/a" }),
    null,
  );
  assert.equal(untrustedFolder({ ok: true }), null);
});

test("the home holds Send for a chat about a ticket until the card and its board folders load", () => {
  const loaded = {
    fromCardId: "c1",
    folderPicked: false,
    cardLoading: false,
    foldersLoading: false,
  };
  assert.equal(homeSendHeld({ ...loaded, cardLoading: true }), true);
  assert.equal(homeSendHeld({ ...loaded, foldersLoading: true }), true);
  assert.equal(homeSendHeld(loaded), false);
  assert.equal(
    homeSendHeld({ ...loaded, foldersLoading: true, folderPicked: true }),
    false,
  );
  assert.equal(
    homeSendHeld({ ...loaded, fromCardId: undefined, foldersLoading: true }),
    false,
  );
});

test("the trust question names the folder in the agreed text", () => {
  assert.equal(TRUST_FOLDER_TITLE, "Trust this folder?");
  assert.equal(
    trustFolderBody("/w/app"),
    "Claude can read and run files in /w/app. The project settings and hooks of this folder run in the chat.",
  );
});

test("createChatRequest sends the account only on a pick", () => {
  const base = {
    text: "hi",
    attachments: [],
    folder: null,
    permissionMode: "ask" as const,
    modelChoice: {},
  };
  assert.equal("accountId" in createChatRequest(base), false);
  assert.equal(
    "accountId" in createChatRequest({ ...base, accountId: null }),
    false,
  );
  assert.equal(createChatRequest({ ...base, accountId: "a2" }).accountId, "a2");
});

test("the home account is the pick, else the account in use, else Default, and none while the list loads", () => {
  const accounts = [
    { id: "a1", inUse: false },
    { id: "a2", inUse: true },
  ];
  assert.equal(homeAccountId(accounts, "a1"), "a1");
  assert.equal(homeAccountId(accounts, null), "a2");
  assert.equal(homeAccountId(undefined, null), undefined);
  assert.equal(homeAccountId([{ id: "a1", inUse: false }], null), "default");
});
