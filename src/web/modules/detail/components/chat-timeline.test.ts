import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  ChatEvent,
  ChatEventBody,
} from "../../../../shared/transcript-events.js";
import { groupChatEvents } from "../domain/chat-groups.js";
import { ChatDiff } from "./ChatDiff.js";
import { ChatEventRow } from "./ChatEventRow.js";
import { ChatMessageList } from "./ChatMessageList.js";
import { ChatWorkGroup } from "./ChatWorkGroup.js";

let seq = 0;

function ev(id: string, body: ChatEventBody): ChatEvent {
  return { id, seq: seq++, ...body };
}

const ok = { text: "done", isError: false, truncated: false };

const EVERY_KIND: ChatEvent[] = [
  ev("u", { type: "user", text: "Please fix it" }),
  ev("a", { type: "assistant", text: "**Sure**" }),
  ev("t", { type: "thinking", text: "plan", durationMs: 3000 }),
  ev("b", {
    type: "tool",
    name: "Bash",
    summary: "npm test",
    detail: { kind: "bash", command: "npm test" },
    result: ok,
  }),
  ev("e", {
    type: "tool",
    name: "Edit",
    summary: "Edit a.ts",
    detail: {
      kind: "edit",
      path: "a.ts",
      added: 3,
      removed: 1,
      hunks: [{ oldStart: 1, newStart: 1, lines: ["-x", "+y"] }],
      truncated: false,
    },
    result: ok,
  }),
  ev("r", {
    type: "tool",
    name: "Read",
    summary: "Read b.ts",
    detail: { kind: "read", path: "b.ts" },
  }),
  ev("x", { type: "error", text: "It broke" }),
  ev("n", { type: "notice", text: "A notice" }),
  ev("c", { type: "compaction", trigger: "auto", preTokens: 151_200 }),
  ev("k", { type: "turn", durationMs: 12_000, costUsd: 0.03 }),
  ev("q", { type: "unknown", entryType: "mystery" }),
];

const render = (events: ChatEvent[]) =>
  renderToStaticMarkup(
    createElement(ChatMessageList, {
      live: true,
      events,
      hasOlder: false,
      loadingOlder: false,
      onLoadOlder: () => {},
    }),
  );

test("every event kind renders a row", () => {
  for (const event of EVERY_KIND) {
    const html = renderToStaticMarkup(createElement(ChatEventRow, { event }));
    assert.notEqual(html, "", event.type);
  }
});

test("the list folds the tool run into one group and tags every row with its ids", () => {
  const html = render(EVERY_KIND);
  assert.match(html, /data-event-ids="t b e r"/);
  assert.match(html, /data-event-ids="u"/);
  assert.match(html, /Ran 1 command, edited 1 file, 1 other action/);
  assert.match(html, /Worked for 12s · \$0\.03/);
  assert.match(html, /Conversation compacted from 151k tokens/);
  assert.match(html, /Unrecognized transcript entry: mystery/);
  assert.match(html, /@5xl\/chat:max-w-5xl/);
  assert.doesNotMatch(html, /npm test<\/pre>/);
});

test("an open group shows its member rows, the running spinner and the failed count", () => {
  const [group] = groupChatEvents(
    [
      ev("b1", {
        type: "tool",
        name: "Bash",
        summary: "ls",
        detail: { kind: "bash", command: "ls" },
        result: { text: "boom", isError: true, truncated: false },
      }),
      ev("b2", {
        type: "tool",
        name: "Bash",
        summary: "sleep 9",
        detail: { kind: "bash", command: "sleep 9" },
      }),
    ],
    true,
  );
  assert.equal(group?.kind, "group");
  if (group?.kind !== "group") return;
  const html = renderToStaticMarkup(
    createElement(ChatWorkGroup, {
      group,
      open: true,
      onOpenChange: () => {},
    }),
  );
  assert.match(html, /Ran 2 commands/);
  assert.match(html, /1 failed/);
  assert.match(html, /role="status"/);
  assert.match(html, /sleep 9/);
  assert.match(html, /max-h-96/);
});

test("the diff box has a file header with the path and the diff stat", () => {
  const html = renderToStaticMarkup(
    createElement(ChatDiff, {
      path: "src/a.ts",
      added: 3,
      removed: 1,
      hunks: [{ oldStart: 1, newStart: 1, lines: ["-x", "+y"] }],
      truncated: false,
    }),
  );
  assert.match(html, /src\/a\.ts/);
  assert.match(html, /aria-label="3 added, 1 removed"/);
  assert.match(html, />\+3</);
  assert.match(html, />-1</);
  assert.match(html, /Unified/);
});

void test("a file tool row shows the file type icon and another tool its hue", () => {
  const [bash, edit, read] = EVERY_KIND.filter((e) => e.type === "tool");
  const html = (event: ChatEvent) =>
    renderToStaticMarkup(createElement(ChatEventRow, { event }));
  assert.match(html(edit), /data-file-icon="typescript"/);
  assert.match(html(read), /data-file-icon="typescript"/);
  assert.match(html(bash), /text-\(--icon-green\)/);
  assert.doesNotMatch(html(bash), /data-file-icon/);
  const failed = { ...read, result: { ...ok, isError: true } };
  assert.doesNotMatch(html(failed), /data-file-icon|--icon-/);
});
