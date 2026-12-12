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

test("the delete text names the scratch folder as deleted, and a picked folder as kept with its path", () => {
  const scratch = deleteChatCopy({
    title: "Plan",
    folder: "/data/chats/1",
    scratch: true,
    mark: null,
  });
  assert.equal(scratch.title, "Delete this chat?");
  assert.match(scratch.description, /scratch folder with every file in it/);
  assert.match(scratch.description, /cannot be undone/);
  assert.doesNotMatch(scratch.description, /\/data\/chats\/1/);
  const picked = deleteChatCopy({
    title: "Plan",
    folder: "/work/app",
    scratch: false,
    mark: "working",
  });
  assert.match(picked.description, /^Claude stops first\./);
  assert.match(
    picked.description,
    /The folder \/work\/app and its files stay\.$/,
  );
  assert.doesNotMatch(picked.description, /scratch/);
});
