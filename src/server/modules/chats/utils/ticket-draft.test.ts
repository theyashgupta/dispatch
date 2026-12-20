import test from "node:test";
import assert from "node:assert/strict";
import { ITEM_DESCRIPTION_MAX } from "../../../../shared/orchestrator-limits.js";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import { linkedDescription, ticketDraft } from "./ticket-draft.js";

const CHAT = { title: "Fix the login", folder: "/work/app" };

let seq = 0;
/** One text event, from a subagent when it has a parent. */
function ev(type: "user" | "assistant", text: string, parent?: string) {
  seq += 1;
  return {
    type,
    text,
    id: `e${seq}`,
    seq,
    ...(parent ? { parent } : {}),
  } as ChatEvent;
}

test("the draft has the chat title, the first message, the last answer and the folder line", () => {
  const draft = ticketDraft(CHAT, [
    ev("user", " The login fails "),
    ev("assistant", "First look"),
    ev("assistant", "Sub step", "tool-1"),
    ev("user", "Fix it"),
    ev("assistant", "Done, the token was old."),
  ]);
  assert.deepEqual(draft, {
    title: "Fix the login",
    description:
      "The login fails\n\nLast answer from Claude:\nDone, the token was old.\n\nFolder: /work/app",
  });
});

test("a chat with no answer yet gives the first message and the folder line only", () => {
  assert.equal(
    ticketDraft(CHAT, [ev("user", "Hello")]).description,
    "Hello\n\nFolder: /work/app",
  );
  assert.equal(
    ticketDraft(CHAT, [ev("user", "Hello"), ev("assistant", "  ")]).description,
    "Hello\n\nFolder: /work/app",
  );
});

test("a chat with no transcript gives the folder line only, or the text of a failed first send", () => {
  assert.equal(ticketDraft(CHAT, []).description, "Folder: /work/app");
  assert.equal(
    ticketDraft({ ...CHAT, failedText: " Hi " }, []).description,
    "Hi\n\nFolder: /work/app",
  );
  assert.equal(
    ticketDraft({ ...CHAT, failedText: "Hi" }, [ev("user", "Sent")])
      .description,
    "Sent\n\nFolder: /work/app",
  );
});

test("a very long first message is cut so the draft with the link line fits the description limit", () => {
  const long = "a".repeat(ITEM_DESCRIPTION_MAX * 2);
  const alone = ticketDraft(CHAT, [ev("user", long)]).description;
  assert.equal(
    linkedDescription(alone, CHAT.title).length,
    ITEM_DESCRIPTION_MAX,
  );
  assert.match(alone, /a…\n\nFolder: \/work\/app$/);

  const both = ticketDraft(CHAT, [
    ev("user", long),
    ev("assistant", "b".repeat(100)),
  ]).description;
  assert.equal(
    linkedDescription(both, CHAT.title).length,
    ITEM_DESCRIPTION_MAX,
  );
  assert.ok(both.includes(`\n${"b".repeat(100)}\n\nFolder:`));

  const half = ticketDraft(CHAT, [
    ev("user", long),
    ev("assistant", "b".repeat(ITEM_DESCRIPTION_MAX)),
  ]).description;
  assert.equal(
    linkedDescription(half, CHAT.title).length,
    ITEM_DESCRIPTION_MAX,
  );
  assert.ok(half.includes("b…"));
});

test("the link line is one line at the end with the chat title", () => {
  assert.equal(
    linkedDescription("Body", "My chat"),
    'Body\n\nFrom the Dispatch chat "My chat".',
  );
});
