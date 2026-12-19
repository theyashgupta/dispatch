import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TERMINAL_QUESTION_REASON } from "../../../shared/composer-state.js";
import type { SessionChatStream } from "../../../shared/stream-chat.js";
import type { StreamRequest } from "../../../shared/stream-session.js";
import { SessionChat } from "./SessionChat.js";

const stream = (
  answerInTerminal: SessionChatStream["answerInTerminal"],
): SessionChatStream => ({
  requests: [
    {
      id: "hook:t1",
      kind: "question",
      toolName: "AskUserQuestion",
      summary: "",
      input: "",
      canAllowSession: false,
      toolUseId: "t1",
      at: "t",
      questions: [
        {
          question: "Which db?",
          options: ["Postgres", "SQLite"],
          descriptions: ["A server", "A file"],
          multiSelect: false,
        },
        { question: "Which checks?", options: ["Lint"], multiSelect: true },
      ],
    },
  ],
  answering: null,
  answerError: null,
  onAnswer: () => undefined,
  answerInTerminal,
  notice: null,
  stop: null,
  hint: null,
  terminalAction: null,
  terminalPending: false,
  terminalError: null,
  onTerminalAction: () => undefined,
});

const chat = (
  answerInTerminal: SessionChatStream["answerInTerminal"],
  request?: StreamRequest,
) =>
  renderToStaticMarkup(
    createElement(SessionChat, {
      sessionId: "s1",
      load: "success",
      found: true,
      events: [],
      hasOlder: false,
      loadingOlder: false,
      formatNote: null,
      status: null,
      composer: {
        enabled: false,
        reason: TERMINAL_QUESTION_REASON,
        permission: false,
      },
      sendPending: false,
      sendFeedback: null,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
      onSend: () => Promise.resolve(true),
      live: true,
      stream: {
        ...stream(answerInTerminal),
        ...(request ? { requests: [request] } : {}),
      },
    }),
  );

const onOpen = () => undefined;

test("a held terminal question keeps every answer of a stream question and adds Answer in terminal", () => {
  const plain = chat(null);
  const held = chat({ readOnly: false, onOpen });
  for (const out of [plain, held]) {
    assert.match(out, />Next</);
    assert.match(out, />Decline</);
    assert.match(out, /Other: type in the box below/);
    assert.match(out, /placeholder="Type your own answer"/);
  }
  assert.match(held, /Answer in terminal/);
  assert.doesNotMatch(plain, /Answer in terminal/);
});

test("a read only question shows every question and option, and one action", () => {
  const out = chat({ readOnly: true, onOpen });
  for (const text of [
    "Which db?",
    "Postgres",
    "A file",
    "Which checks?",
    "Lint",
    "Answer it there",
  ]) {
    assert.ok(out.includes(text), text);
  }
  const start = out.indexOf("<section");
  const panel = out.slice(start, out.indexOf("</section>"));
  assert.equal(panel.match(/<button/g)?.length, 1);
  assert.match(panel, /Answer in terminal/);
  assert.doesNotMatch(panel, /Decline|Next|Other:|type your own/);
});

test("a read only question locks the composer and says where to answer", () => {
  const out = chat({ readOnly: true, onOpen });
  assert.ok(out.includes(TERMINAL_QUESTION_REASON));
  assert.match(out, /<textarea[^>]*disabled=""/);
  assert.doesNotMatch(out, /Type your own answer/);
});

const permission: StreamRequest = {
  id: "r1",
  kind: "permission",
  toolName: "Bash",
  summary: "run\u202e",
  input: "ls\x1b",
  folder: "/work\x85",
  account: "Personal",
  agent: "Assistant",
  canAllowSession: true,
  at: "t",
  options: [
    { id: "deny", label: "Refuse", scope: "once", kind: "deny" },
    { id: "allow_once", label: "Run once", scope: "once", kind: "allow" },
  ],
};

async function renderPermission(closing: boolean) {
  const { ChatRequestCard } = await import("./ChatRequestCard.js");
  const { EMPTY_DRAFT } = await import("../../../shared/question-steps.js");
  return renderToStaticMarkup(
    createElement(ChatRequestCard, {
      closing,
      request: permission,
      pending: false,
      error: null,
      onAnswer: () => assert.fail("A permission needs a user action"),
      draft: EMPTY_DRAFT,
      onDraft: () => {},
      waiting: 0,
      onLeave: () => {},
    }),
  );
}

test("a permission reply is protected from a tab reload", async () => {
  assert.match(await renderPermission(false), /<textarea[^>]*data-composer/);
});

test("a permission panel is inert only during the fade", async () => {
  const open = await renderPermission(false);
  assert.match(open, /<section[^>]*animate-chat-rise/);
  assert.doesNotMatch(open, /<section[^>]*inert/);
  const closing = await renderPermission(true);
  assert.match(closing, /<section[^>]*inert=""/);
  assert.match(closing, /<section[^>]*animate-fade-out/);
});

test("permission buttons follow source order and show visible context without autofocus", () => {
  const html = chat(null, permission);
  const panel = html.slice(
    html.indexOf("<section"),
    html.indexOf("</section>"),
  );
  assert.equal(panel.match(/<button/g)?.length, 2);
  const buttons = panel.match(/<button[^>]*>/g)!;
  assert.equal(buttons[0], buttons[1]);
  assert.match(buttons[0], /data-variant="secondary" data-size="sm"/);
  assert.match(panel, />Refuse<.*>Run once</);
  assert.doesNotMatch(panel, /autofocus|Allow for this session/i);
  for (const text of [
    "Assistant asks for permission",
    "Personal",
    "/work\\u{0085}",
    "ls\\u{001B}",
    "run\\u{202E}",
  ])
    assert.ok(panel.includes(text), text);
});

test("a terminal permission offers only Open in terminal", () => {
  const html = chat({ readOnly: true, onOpen }, { ...permission, options: [] });
  const panel = html.slice(
    html.indexOf("<section"),
    html.indexOf("</section>"),
  );
  assert.equal(panel.match(/<button/g)?.length, 1);
  assert.match(panel, /Open in terminal/);
  assert.doesNotMatch(panel, /Allow|Deny|textarea|This question/);
});
