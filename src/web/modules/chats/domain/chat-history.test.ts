import assert from "node:assert/strict";
import test from "node:test";
import { CHAT_TITLE_MAX } from "../../../../shared/chats.js";
import {
  chatGroups,
  deleteChatCopy,
  renameError,
  SIDEBAR_CHAT_LIMIT,
  sidebarChats,
} from "./chat-history.js";
import type { ChatMark } from "./chat-state.js";

const NOW = new Date(2026, 9, 10, 12, 0);
const local = (day: number, hour = 12, minute = 0) =>
  new Date(2026, 9, day, hour, minute).toISOString();
const chat = (id: string, lastMessageAt: string, pinnedAt?: string) => ({
  id,
  lastMessageAt,
  ...(pinnedAt === undefined ? {} : { pinnedAt }),
});
const names = (r: { groups: { name: string; chats: { id: string }[] }[] }) =>
  r.groups.map((g) => [g.name, g.chats.map((c) => c.id)]);

test("each chat goes to its group on the local calendar, at the midnight edges", () => {
  const result = chatGroups(
    [
      chat("p", local(1), local(9)),
      chat("future", local(11)),
      chat("today", local(10, 0, 0)),
      chat("yesterday-late", local(9, 23, 59)),
      chat("yesterday", local(9, 0, 0)),
      chat("week", local(8, 23, 59)),
      chat("week-edge", local(2, 0, 0)),
      chat("older", local(1, 23, 59)),
    ],
    NOW,
  );
  assert.deepEqual(names(result), [
    ["Pinned", ["p"]],
    ["Today", ["future", "today"]],
    ["Yesterday", ["yesterday-late", "yesterday"]],
    ["Previous 7 days", ["week", "week-edge"]],
    ["Older", ["older"]],
  ]);
});

test("a pinned chat stays in Pinned whatever its message time, in the given order", () => {
  const result = chatGroups(
    [chat("b", local(10), local(5)), chat("a", local(1), local(4))],
    NOW,
  );
  assert.deepEqual(names(result), [["Pinned", ["b", "a"]]]);
});

test("no chats is no group, one chat is one group", () => {
  assert.deepEqual(chatGroups([], NOW), { groups: [] });
  assert.deepEqual(names(chatGroups([chat("x", local(10))], NOW)), [
    ["Today", ["x"]],
  ]);
});

const row = (i: number, mark: ChatMark | null = null, pinnedAt?: string) => ({
  ...chat(`c${i}`, new Date(NOW.getTime() - i * 3_600_000).toISOString()),
  ...(pinnedAt === undefined ? {} : { pinnedAt }),
  mark,
});
const rows = (n: number) => Array.from({ length: n }, (_, i) => row(i));
const ids = (r: { chats: { id: string }[] }) => r.chats.map((c) => c.id);
const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => `c${from + i}`);

test("the sidebar shows at most 8 chats and counts the rest", () => {
  assert.equal(SIDEBAR_CHAT_LIMIT, 8);
  assert.deepEqual(sidebarChats([], null), { chats: [], hidden: 0 });
  assert.deepEqual(ids(sidebarChats(rows(1), null)), ["c0"]);
  assert.equal(sidebarChats(rows(8), null).hidden, 0);
  assert.deepEqual(ids(sidebarChats(rows(8), null)), range(0, 8));
  const nine = sidebarChats(rows(9), null);
  assert.deepEqual(ids(nine), range(0, 8));
  assert.equal(nine.hidden, 1);
  const many = sidebarChats(rows(200), null);
  assert.deepEqual(ids(many), range(0, 8));
  assert.equal(many.hidden, 192);
});

test("3 pinned chats show first, then the 5 newest of 10 recent chats", () => {
  const list = [
    row(100, null, local(9)),
    row(101, null, local(8)),
    row(102, null, local(7)),
    ...rows(10),
  ];
  const result = sidebarChats(list, null);
  assert.deepEqual(ids(result), ["c100", "c101", "c102", ...range(0, 5)]);
  assert.equal(result.hidden, 5);
});

test("a chat that needs you at place 30 takes the place of the oldest chat that is not pinned", () => {
  const list = [row(100, null, local(9)), ...rows(40)];
  list[30] = row(29, "needs-you");
  const result = sidebarChats(list, null);
  assert.deepEqual(ids(result), ["c100", ...range(0, 6), "c29"]);
  assert.equal(result.hidden, 33);
});

test("the open chat at place 50 always shows, in its place of the list", () => {
  const result = sidebarChats(rows(60), "c50");
  assert.deepEqual(ids(result), [...range(0, 7), "c50"]);
  assert.equal(result.hidden, 52);
});

test("9 running chats all show, past the limit, and no other chat shows", () => {
  const list = rows(30).map((c, i) =>
    i % 3 === 2 && i < 27 ? { ...c, mark: "working" as const } : c,
  );
  const result = sidebarChats(list, null);
  assert.deepEqual(
    ids(result),
    list.filter((c) => c.mark !== null).map((c) => c.id),
  );
  assert.equal(result.chats.length, 9);
  assert.equal(result.hidden, 21);
});

test("the shown chats keep the list order and their group labels", () => {
  const list = [
    chat("p", local(1), local(9)),
    ...["a", "b", "c", "d", "e", "f"].map((id) => chat(id, local(10))),
    chat("y", local(9)),
    chat("w", local(5)),
    chat("old", local(1)),
  ].map((c) => ({ ...c, mark: null as ChatMark | null }));
  list[9] = { ...list[9], mark: "needs-you" };
  const shown = sidebarChats(list, null);
  assert.deepEqual(names(chatGroups(shown.chats, NOW)), [
    ["Pinned", ["p"]],
    ["Today", ["a", "b", "c", "d", "e", "f"]],
    ["Older", ["old"]],
  ]);
  assert.equal(shown.hidden, 2);
});

test("a rename needs a title of 1 to the maximum characters after the trim", () => {
  assert.equal(renameError("  ok "), null);
  assert.equal(renameError(""), "empty");
  assert.equal(renameError("   "), "empty");
  assert.equal(renameError("a".repeat(CHAT_TITLE_MAX)), null);
  assert.equal(renameError("a".repeat(CHAT_TITLE_MAX + 1)), "too-long");
});

const scratchChat = (files?: number | null) => ({
  title: "Plan",
  folder: "/data/chats/1",
  scratch: true,
  mark: null,
  ...(files === undefined ? {} : { files }),
});

test("the delete text of a scratch chat names the folder as deleted with its file count, and the conversation file as kept", () => {
  const counted = deleteChatCopy(scratchChat(3));
  assert.equal(counted.title, "Delete this chat?");
  assert.equal(
    counted.description,
    'The chat "Plan" in Dispatch and its scratch folder with 3 files are deleted. This cannot be undone. The Claude conversation file stays.',
  );
  assert.match(
    deleteChatCopy(scratchChat(1)).description,
    /its scratch folder with 1 file are deleted\./,
  );
  const plain =
    'The chat "Plan" in Dispatch and its scratch folder are deleted. This cannot be undone. The Claude conversation file stays.';
  assert.equal(deleteChatCopy(scratchChat(0)).description, plain);
  assert.equal(deleteChatCopy(scratchChat()).description, plain);
  assert.doesNotMatch(plain, /\/data\/chats\/1|messages/);
});

test("the delete text of a scratch chat whose folder the delete keeps says only the chat is deleted and the folder stays", () => {
  assert.equal(
    deleteChatCopy(scratchChat(null)).description,
    'The chat "Plan" in Dispatch is deleted. This cannot be undone. The Claude conversation file and the folder /data/chats/1 with its files stay.',
  );
});

test("the delete text of a picked folder keeps the folder with its path and the conversation file", () => {
  const picked = deleteChatCopy({
    title: "Plan",
    folder: "/work/app",
    scratch: false,
    mark: null,
    files: null,
  });
  assert.equal(
    picked.description,
    'The chat "Plan" in Dispatch is deleted. This cannot be undone. The Claude conversation file and the folder /work/app with its files stay.',
  );
});

test("the delete text of a running chat says that Claude stops first", () => {
  const running = deleteChatCopy({ ...scratchChat(2), mark: "working" });
  assert.equal(
    running.description,
    'Claude stops first. The chat "Plan" in Dispatch and its scratch folder with 2 files are deleted. This cannot be undone. The Claude conversation file stays.',
  );
});
