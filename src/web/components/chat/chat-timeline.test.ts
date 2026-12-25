import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  ChatEvent,
  ChatEventBody,
  ToolResult,
} from "../../../shared/transcript-events.js";
import { groupChatEvents } from "../../../shared/chat-groups.js";
import { ChatDiff, TurnChanges } from "./ChatDiff.js";
import { ChatEventRow } from "./ChatEventRow.js";
import { ChatMessageList } from "./ChatMessageList.js";
import { ChatSubagents } from "./ChatSubagentRow.js";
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
  ev("cc", { type: "context_cleared" }),
  ev("k", { type: "turn", durationMs: 12_000, costUsd: 0.03 }),
  ev("q", { type: "unknown", entryType: "mystery" }),
];

const render = (
  events: ChatEvent[],
  extra: Partial<Parameters<typeof ChatMessageList>[0]> = {},
) =>
  renderToStaticMarkup(
    createElement(ChatMessageList, {
      live: true,
      history: false,
      events,
      hasOlder: false,
      loadingOlder: false,
      onLoadOlder: () => {},
      ...extra,
    }),
  );

test("every event kind renders a row", () => {
  for (const event of EVERY_KIND) {
    const html = renderToStaticMarkup(createElement(ChatEventRow, { event }));
    assert.notEqual(html, "", event.type);
  }
});

test("the list folds the tool run into one group and tags every row with its ids", () => {
  const html = render(EVERY_KIND.slice(1, 9), { working: true });
  assert.match(html, /data-event-ids="t b e r"/);
  assert.match(render([EVERY_KIND[0]]), /data-event-ids="u"/);
  assert.match(html, /Ran 1 command, edited 1 file, 1 other action/);
  assert.match(render(EVERY_KIND.slice(10)), /Worked for 12s · \$0\.03/);
  assert.match(html, /Context compacted from 151k tokens/);
  assert.match(
    render(EVERY_KIND.slice(10)),
    /Unrecognized transcript entry: mystery/,
  );
  assert.match(html, /max-w-184/);
  assert.match(html, /@5xl\/chat:max-w-6xl/);
  assert.doesNotMatch(html, /npm test<\/pre>/);
});

test("a cleared context is a full width divider and a compaction summary is folded", () => {
  const cleared = renderToStaticMarkup(
    createElement(ChatEventRow, {
      event: ev("cc", { type: "context_cleared" }),
    }),
  );
  assert.match(cleared, /Context cleared/);
  assert.match(cleared, /role="separator"|data-slot="separator"/);
  const compacted = renderToStaticMarkup(
    createElement(ChatEventRow, {
      event: ev("cp", { type: "compaction", summary: "The plan so far" }),
    }),
  );
  assert.match(compacted, /Context compacted/);
  assert.match(compacted, /aria-expanded="false"/);
  assert.doesNotMatch(compacted, /The plan so far/);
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
  assert.match(html, /Running sleep 9/);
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

const agentCall = (
  id: string,
  state: "running" | "done",
  extra = {},
): ChatEvent =>
  ev(id, {
    type: "tool",
    name: "Agent",
    summary: "Agent",
    detail: {
      kind: "task",
      description: `Explore ${id}`,
      prompt: "Look around",
      agentType: "Explore",
      agent: { id: `a-${id}`, state },
    },
    ...extra,
  });

test("a subagent renders as its own row with type, state and the live summary row", () => {
  const html = render([
    ev("u1", { type: "user", text: "go" }),
    agentCall("k1", "running"),
    {
      ...ev("k1:s1", {
        type: "tool",
        name: "Bash",
        summary: "ls",
        detail: { kind: "bash", command: "ls" },
      }),
      parent: "k1",
    },
  ]);
  assert.match(html, /data-event-ids="k1 k1:s1"/);
  assert.match(html, /Explore k1/);
  assert.match(html, />Explore</);
  assert.match(html, />Working</);
  assert.match(html, /1 subagent working/);
  assert.doesNotMatch(html, />ls</);
});

test("consecutive subagents fold into one group with the state counts", () => {
  const html = render([agentCall("k1", "running"), agentCall("k2", "done")], {
    working: true,
  });
  assert.match(html, /2 subagents/);
  assert.match(html, /1 working · 1 done/);
  assert.match(html, /2 subagents, 1 working/);
});

test("the working row shows only when a turn runs or a subagent works", () => {
  const events = [ev("u1", { type: "user", text: "go" })];
  assert.doesNotMatch(render(events), />Working…</);
  assert.match(render(events, { working: true }), />Working…</);
});

test("an answered tool renders a resolved card, from the transcript or a local answer", () => {
  const bash = (id: string, result?: ToolResult) =>
    ev(id, {
      type: "tool",
      name: "Bash",
      summary: `run ${id}`,
      detail: { kind: "bash", command: "x" },
      ...(result ? { result } : {}),
    });
  const denied = render(
    [
      bash("d1", {
        text: "Not now",
        isError: true,
        truncated: false,
        decision: "deny",
      }),
    ],
    { working: true },
  );
  assert.match(denied, /Denied/);
  assert.match(denied, /Not now/);
  const local = render([bash("l1")], {
    working: true,
    localAnswers: { l1: { choice: "allow_session" } },
  });
  assert.match(local, /Allowed for this session/);
  const question = render([
    ev("q1", {
      type: "tool",
      name: "AskUserQuestion",
      summary: "Question",
      detail: {
        kind: "question",
        questions: [
          { question: "Pick a color", options: ["Red"], multiSelect: false },
        ],
      },
      result: {
        text: 'Your questions have been answered: "Pick a color"="Red".',
        isError: false,
        truncated: false,
      },
    }),
  ]);
  assert.match(question, /Pick a color/);
  assert.match(question, />Red</);
  assert.match(question, /Answered/);
});

test("an open subagent shows its steps, its result and a step answered by its bare tool_use id", () => {
  const [item] = groupChatEvents(
    [
      agentCall("k1", "done", {
        result: { text: "**Found it**", isError: false, truncated: false },
      }),
      {
        ...ev("a-k1:toolu_9", {
          type: "tool",
          name: "Bash",
          summary: "rm -r build",
          detail: { kind: "bash", command: "rm -r build" },
        }),
        parent: "k1",
      },
    ],
    true,
  );
  if (item?.kind !== "subagents") return assert.fail("not a subagents item");
  const html = renderToStaticMarkup(
    createElement(ChatSubagents, {
      item,
      live: true,
      openIds: new Set(["k1"]),
      onOpenChange: () => {},
      localAnswers: { toolu_9: { choice: "deny", message: "Too risky" } },
    }),
  );
  assert.match(html, /rm -r build/);
  assert.match(html, /Denied/);
  assert.match(html, /Too risky/);
  assert.match(html, /<strong>Found it<\/strong>/);
  assert.match(html, />Done</);
});

test("the working row reads its turn timer from the newest user message", () => {
  const html = render(
    [
      {
        ...ev("u1", { type: "user", text: "go" }),
        at: new Date().toISOString(),
      },
    ],
    { working: true },
  );
  assert.match(html, /Working…/);
  assert.match(html, /tabular-nums/);
});

test("a long user message folds behind Show more, a short one has no toggle", () => {
  const long = renderToStaticMarkup(
    createElement(ChatEventRow, {
      event: ev("u1", { type: "user", text: "line\n".repeat(20) }),
    }),
  );
  assert.match(long, /line-clamp-6/);
  assert.match(long, /aria-expanded="false"/);
  assert.match(long, />Show more</);
  const short = renderToStaticMarkup(
    createElement(ChatEventRow, {
      event: ev("u2", { type: "user", text: "hi" }),
    }),
  );
  assert.doesNotMatch(short, /Show more|line-clamp/);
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

test("all 200 history rows have content and start without motion", () => {
  const events = Array.from({ length: 200 }, (_, index) =>
    ev(String(index), { type: "user", text: "Message " + String(index) }),
  );
  const html = render(events);
  assert.equal(html.match(/data-event-id=/g)?.length, 200);
  assert.doesNotMatch(html, /data-enter=/);
  for (const event of events)
    assert.ok(html.includes("Message " + event.id + "<"));
});

const command = ev("cmd", {
  type: "tool",
  name: "Bash",
  summary: "Test",
  detail: { kind: "bash", command: "npm test" },
});
const completed = ev("end", {
  type: "tool",
  name: "Read",
  summary: "Read x",
  detail: { kind: "read", path: "x" },
  result: ok,
});
const pair = [completed, command];

test("the latest group opens during work and stays open between calls", () => {
  for (const events of [pair, [completed, { ...completed, id: "next" }]]) {
    const html = render(events, { working: true });
    assert.match(html, /aria-expanded="true"/);
    assert.match(html, /Working…/);
  }
});
test("a request keeps the group open without the working line", () => {
  const html = render(
    [
      ...pair,
      ev("ask", {
        type: "tool",
        name: "Ask",
        summary: "Ask",
        detail: { kind: "question", questions: [] },
      }),
    ],
    { requestOpen: true },
  );
  assert.match(html, /aria-expanded="true"/);
  assert.doesNotMatch(html, /Working…/);
});
test("idle live sessions and earlier groups lose their running state", () => {
  assert.doesNotMatch(render(pair), /Running npm test|aria-expanded="true"/);
  const reply = ev("reply", { type: "assistant", text: "Done" });
  assert.doesNotMatch(
    render([...pair, reply], { working: true }),
    /aria-expanded="true"|Running npm test/,
  );
  assert.equal(
    render(
      [...pair, reply, { ...completed, id: "x" }, { ...command, id: "y" }],
      { working: true },
    ).match(/aria-expanded="true"/g)?.length,
    1,
  );
});
test("a single tool shows its command, spinner and one working line until the result", () => {
  const html = render([command], { working: true });
  assert.match(html, />Bash npm test</);
  assert.match(html, /role="status"/);
  assert.equal(html.match(/Running npm test/g)?.length, 1);
  assert.doesNotMatch(render([completed], { working: true }), /Reading x/);
});

test("the finished tool gallery keeps the turn live with the result in an open group", () => {
  const gallery = readFileSync(
    new URL("../../gallery-main.tsx", import.meta.url),
    "utf8",
  );
  const scene = gallery.slice(
    gallery.indexOf("function ChatActivityGallery"),
    gallery.indexOf("function ChatCopy"),
  );
  assert.match(scene, /#chat-finished/);
  assert.match(scene, /working=\{preview \|\| !!items\}/);
  assert.equal(command.type, "tool");
  const html = render([completed, { ...command, result: ok }], {
    working: true,
  });
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, />Test</);
  assert.match(html, /Working…/);
  assert.doesNotMatch(html, /Running npm test/);
});

test("the scroll gallery switches three states around one mounted chat", () => {
  const gallery = readFileSync(
    new URL("../../gallery-main.tsx", import.meta.url),
    "utf8",
  );
  assert.match(gallery, /#chat-scroll/);
  const scene = gallery.slice(
    gallery.indexOf("function ChatActivityGallery"),
    gallery.indexOf("function ChatCopy"),
  );
  assert.equal(scene.match(/<SessionChat\b/g)?.length, 1);
  assert.doesNotMatch(scene, /<SessionChat[^>]*\bkey=/);
  assert.match(scene, /scroll-phase-/);
  assert.match(scene, /chatHistory/);
  assert.match(scene, /\[0, 1, 2\]/);
});

test("partial text uses the ordinary assistant row and stable event id", () => {
  const partial = ev("live", {
    type: "assistant",
    partial: true,
    text: "**Hello** world",
  });
  const html = render([partial]);
  assert.match(html, /data-event-id="live"/);
  assert.match(html, /<strong>Hello<\/strong> world/);
  assert.equal(
    render([ev("empty", { type: "assistant", partial: true, text: "" })]),
    render([]),
  );
});

test("the list passes final answer state through the item row even while another turn runs", () => {
  const events = [
    ...EVERY_KIND.slice(0, 4),
    ev("final", { type: "assistant", text: "Final" }),
    ev("next", { type: "user", text: "Again" }),
    ev("last", { type: "assistant", text: "Last" }),
  ];
  for (const extra of [{ working: true }, { requestOpen: true }, {}]) {
    const html = render(events, extra);
    assert.equal(
      html.match(/aria-label="Copy answer"/g)?.length,
      extra.working || extra.requestOpen ? 1 : 2,
    );
    assert.match(html, /Final<\/p>.*aria-label="Copy answer"/s);
    assert.equal(html.match(/aria-label="Copy message"/g)?.length, 2);
  }
});

test("folding a user row leaves the copy control and time reachable", () => {
  const event = {
    ...ev("long", { type: "user", text: "word ".repeat(400) }),
    at: "2025-03-05T12:00:00Z",
  };
  const html = renderToStaticMarkup(createElement(ChatEventRow, { event }));
  assert.match(html, /Show more/);
  assert.match(html, /aria-label="Copy message"/);
  assert.match(html, /<time/);
});

test("the read aids gallery uses the conversation list with a streaming fence", () => {
  const gallery = readFileSync(
    new URL("../../gallery-main.tsx", import.meta.url),
    "utf8",
  );
  const scene = gallery.slice(
    gallery.indexOf("function ChatReadAids"),
    gallery.indexOf("function ChatMotion"),
  );
  assert.match(gallery, /#chat-read-aids/);
  assert.match(scene, /<ChatMessageList/);
  assert.match(scene, /partial: true/);
  assert.match(scene, /~~~js/);
});

test("a background turn leaves the completed answer's button in place", () => {
  const events = [
    ev("prompt", { type: "user", text: "Start" }),
    ev("first", { type: "assistant", text: "Started" }),
    ev("end", { type: "turn" }),
    ev("notice", { type: "notice", text: "Background task" }),
    ev("second", { type: "assistant", text: "Working", partial: true }),
  ];
  const html = render(events, { working: true });
  assert.match(
    html,
    /Started<\/p>.*aria-label="Copy answer".*Background task/s,
  );
  assert.equal(html.match(/aria-label="Copy answer"/g)?.length, 1);
});

test("final answers and user bubbles leave no extra vertical spacing around metadata", () => {
  for (const type of ["user", "assistant"] as const) {
    const event = ev(type, { type, text: "Hello" });
    const html = renderToStaticMarkup(
      createElement(ChatEventRow, { event, finalAnswer: true }),
    );
    assert.doesNotMatch(html.split(">")[0], /\b(?:pb|py|gap|gap-y)-/);
    assert.match(html, /aria-label="Copy (answer|message)"/);
  }
});

test("closed turns unmount work and keep the error and final answer mounted", () => {
  const html = render([
    ...EVERY_KIND.slice(0, 5),
    completed,
    EVERY_KIND[6],
    ev("final", { type: "assistant", text: "Done" }),
  ]);
  assert.match(html, /Worked/);
  assert.match(html, /View changes/);
  assert.match(html, /It broke/);
  assert.match(html, /Done/);
  assert.doesNotMatch(html, /data-event-id="t"|Sure|Ran 1 command/);
  assert.match(
    render(EVERY_KIND.slice(0, 6), { working: true }),
    /data-event-id="t"/,
  );
});

test("diff colors span lines on each side and unknown files stay plain", () => {
  const diff = (path: string) =>
    renderToStaticMarkup(
      createElement(ChatDiff, {
        path,
        added: 2,
        removed: 2,
        truncated: false,
        hunks: [
          {
            oldStart: 0,
            newStart: 0,
            lines: [
              "-/* old",
              "-const old */",
              "+const text = `start",
              "+inside`;",
              " const after = 42;",
            ],
          },
        ],
      }),
    );
  const colored = diff("code.ts");
  assert.match(colored, /hljs-comment">const old/);
  assert.match(colored, /hljs-string">inside/);
  assert.match(colored, /hljs-number">42/);
  assert.match(colored, /bg-danger-soft/);
  assert.match(colored, /bg-ok-soft/);
  assert.doesNotMatch(diff("code.unrecognized"), /hljs-/);
});

test("a retry leaves failed calls inside the fold with the turn cost and no failure count", () => {
  const failed = (id: string) =>
    ev(id, {
      type: "tool",
      name: "Run",
      summary: id,
      detail: { kind: "bash", command: "run" },
      result: { ...ok, isError: true },
    });
  const html = render(
    [
      EVERY_KIND[0],
      EVERY_KIND[2],
      failed("first"),
      failed("second"),
      EVERY_KIND[10],
      ev("retry", { type: "user", text: "Try once more" }),
    ],
    { working: true },
  );
  assert.doesNotMatch(html, /data-event-id="(?:first|second)"|2 failed/);
  assert.match(html, /\$0\.03/);
  assert.equal(html.match(/Worked for 12s/g)?.length, 1);
});

test("the timeline gallery includes a single file and a long turn", () => {
  const gallery = readFileSync(
    new URL("../../gallery-main.tsx", import.meta.url),
    "utf8",
  );
  assert.match(gallery, /#chat-timeline/);
  assert.match(gallery, /function ChatTimeline\(/);
  assert.match(gallery, /mode === "Many"/);
});

test("a paged turn can fold without its user and a wake has its own row", () => {
  const html = render([
    completed,
    ev("boundary", { type: "turn", durationMs: 2000 }),
    ev("wake", { type: "thinking", text: "Working" }),
    ev("response", { type: "assistant", text: "Finished" }),
  ]);
  assert.match(html, /Worked for 2s/);
  assert.equal(html.match(/Worked/g)?.length, 1);
  assert.doesNotMatch(html, /data-event-id="end"/);
  assert.match(html, /data-event-id="wake"/);
  assert.match(html, /Finished/);
});

test("the same diff hunk reuses colors with a fresh array and keeps languages separate", () => {
  let reads = 0;
  const hunk = {
    oldStart: 1,
    newStart: 1,
    get lines() {
      reads++;
      return ["+const result = 1;"];
    },
  };
  const draw = (path: string) =>
    renderToStaticMarkup(
      createElement(ChatDiff, {
        path,
        hunks: [hunk],
        added: 1,
        removed: 0,
        truncated: false,
      }),
    );
  assert.match(draw("index.ts"), /hljs-keyword/);
  const before = reads;
  assert.match(draw("index.ts"), /hljs-keyword/);
  assert.equal(reads, before);
  assert.doesNotMatch(draw("index.unknown"), /hljs-keyword/);
});

test("the diff transformer needs no file assertion and timeline components have no declaration comments", () => {
  const diff = readFileSync(new URL("./ChatDiff.tsx", import.meta.url), "utf8");
  const list = readFileSync(
    new URL("./ChatMessageList.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(diff, /as (?:Parameters<typeof highlight>|VFile)/);
  for (const source of [diff, list])
    assert.doesNotMatch(
      source,
      /\*\/\s*export function (?:TurnChanges|ChatMessageList)\(/,
    );
});

test("the paged gallery loads the prompt before the same turn boundary", () => {
  const gallery = readFileSync(
    new URL("../../gallery-main.tsx", import.meta.url),
    "utf8",
  );
  assert.match(gallery, /paged-work/);
  assert.match(gallery, /paged-end/);
});

test("the changes button shows totals without building files", () => {
  let builds = 0;
  const html = renderToStaticMarkup(
    createElement(TurnChanges, {
      added: 3,
      removed: 2,
      files: () => {
        builds++;
        return [];
      },
    }),
  );
  assert.match(html, /3 added, 2 removed/);
  assert.equal(builds, 0);
});
