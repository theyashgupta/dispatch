import assert from "node:assert/strict";
import test from "node:test";
import { CHAT_TITLE_MAX } from "../../../../shared/chats.js";
import { chatGroups, deleteChatCopy, renameError } from "./chat-history.js";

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
  assert.equal(result.hidden, 0);
});

test("a pinned chat stays in Pinned whatever its message time, in the given order", () => {
  const result = chatGroups(
    [chat("b", local(10), local(5)), chat("a", local(1), local(4))],
    NOW,
  );
  assert.deepEqual(names(result), [["Pinned", ["b", "a"]]]);
});

test("no chats is no group, one chat is one group", () => {
  assert.deepEqual(chatGroups([], NOW), { groups: [], hidden: 0 });
  assert.deepEqual(names(chatGroups([chat("x", local(10))], NOW)), [
    ["Today", ["x"]],
  ]);
});

test("the limit cuts the list before the groups and counts the rest", () => {
  const many = Array.from({ length: 200 }, (_, i) =>
    chat(`c${i}`, new Date(NOW.getTime() - i * 3_600_000).toISOString()),
  );
  const result = chatGroups(many, NOW, 20);
  assert.equal(
    result.groups.reduce((n, g) => n + g.chats.length, 0),
    20,
  );
  assert.equal(result.hidden, 180);
  assert.equal(chatGroups(many.slice(0, 5), NOW, 20).hidden, 0);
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
