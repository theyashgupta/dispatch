import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type {
  ChatEventBody,
  ToolDetail,
  ToolResult,
} from "../../../../shared/transcript-events.js";
import {
  localAnswerFor,
  parseQuestionAnswers,
  resolvedCard,
} from "./chat-resolved.js";

type ToolEvent = Extract<ChatEventBody, { type: "tool" }>;

const tool = (detail: ToolDetail, result?: ToolResult): ToolEvent => ({
  type: "tool",
  name: detail.kind,
  summary: "npm test",
  detail,
  ...(result === undefined ? {} : { result }),
});
const res = (text: string, extra: Partial<ToolResult> = {}): ToolResult => ({
  text,
  isError: false,
  truncated: false,
  ...extra,
});
const bash: ToolDetail = { kind: "bash", command: "npm test" };
const questions = [
  { question: "Pick a color", options: ["Red", "Blue"], multiSelect: false },
  { question: "Pick sizes", options: ["S", "M"], multiSelect: true },
];

test("parseQuestionAnswers reads each known question, commas and quotes included", () => {
  const text =
    'Your questions have been answered: "Pick a color"="Red "dark"", "Pick sizes"="S, M". You can now continue.';
  assert.deepEqual(parseQuestionAnswers(text, questions), [
    { question: "Pick a color", answer: 'Red "dark"' },
    { question: "Pick sizes", answer: "S, M" },
  ]);
  assert.deepEqual(parseQuestionAnswers('"Pick a color"="Blue"', questions), [
    { question: "Pick a color", answer: "Blue" },
  ]);
  assert.deepEqual(parseQuestionAnswers("something else", questions), []);
});

test("a permission decision from the transcript names the answer and the deny reason", () => {
  assert.equal(
    resolvedCard(tool(bash, res("ok", { decision: "allow_once" })))?.answer,
    "Allowed once",
  );
  assert.equal(
    resolvedCard(tool(bash, res("ok", { decision: "allow_session" })))?.answer,
    "Allowed for this session",
  );
  const denied = resolvedCard(
    tool(bash, res("Not now", { decision: "deny", isError: true })),
  );
  assert.deepEqual(
    [denied?.kind, denied?.asked, denied?.answer, denied?.tone, denied?.note],
    ["permission", "npm test", "Denied", "error", "Not now"],
  );
});

test("a tool with no decision is no card, unless a local answer bridges it", () => {
  assert.equal(resolvedCard(tool(bash, res("ok"))), null);
  assert.equal(resolvedCard(tool(bash)), null);
  assert.equal(
    resolvedCard(tool(bash), { choice: "allow_session" })?.answer,
    "Allowed for this session",
  );
  const local = resolvedCard(tool(bash), { choice: "deny", message: "No" });
  assert.equal(local?.note, "No");
  assert.equal(
    resolvedCard(tool(bash, res("ok", { decision: "allow_once" })), {
      choice: "deny",
    })?.answer,
    "Allowed once",
  );
});

test("a question card lists the picked answers from the result or the local answer", () => {
  const detail: ToolDetail = { kind: "question", questions };
  const answered = resolvedCard(
    tool(
      detail,
      res('Your questions have been answered: "Pick a color"="Red".'),
    ),
  );
  assert.equal(answered?.asked, "Questions");
  assert.deepEqual(answered?.lines, [
    { question: "Pick a color", answer: "Red" },
  ]);
  const raw = resolvedCard(tool(detail, res("odd text")));
  assert.equal(raw?.note, "odd text");
  assert.equal(resolvedCard(tool(detail)), null);
  const local = resolvedCard(tool(detail), {
    choice: "answer",
    answers: { "Pick sizes": "M", "Pick a color": "Blue" },
  });
  assert.deepEqual(
    local?.lines.map((l) => l.answer),
    ["Blue", "M"],
  );
  const denied = resolvedCard(
    tool(detail, res("skip", { decision: "deny", isError: true })),
  );
  assert.deepEqual([denied?.answer, denied?.note], ["Denied", "skip"]);
});

test("a plan card reads approved or rejected with the reason", () => {
  const detail: ToolDetail = { kind: "plan", plan: "# Plan" };
  assert.equal(resolvedCard(tool(detail, res("ok")))?.answer, "Plan approved");
  const rejected = resolvedCard(
    tool(detail, res("Add tests", { decision: "deny", isError: true })),
  );
  assert.deepEqual(
    [rejected?.asked, rejected?.answer, rejected?.note],
    ["Plan", "Plan rejected", "Add tests"],
  );
  assert.equal(resolvedCard(tool(detail)), null);
  assert.equal(
    resolvedCard(tool(detail), { choice: "allow_once" })?.answer,
    "Plan approved",
  );
});

test("the CLI stock rejection sentence is no note on a plan or a denied permission", () => {
  const fixture = new URL(
    "../../../../server/test-support/fixtures/transcripts/tool-exit-plan-mode.jsonl",
    import.meta.url,
  );
  const stock = readFileSync(fixture, "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as { message?: { content?: unknown } })
    .flatMap((e) =>
      Array.isArray(e.message?.content)
        ? (e.message.content as {
            type?: string;
            is_error?: boolean;
            content?: string;
          }[])
        : [],
    )
    .find((b) => b.type === "tool_result" && b.is_error === true) as {
    content: string;
  };
  const rejected = { decision: "deny" as const, isError: true };
  const plan = resolvedCard(
    tool({ kind: "plan", plan: "# Plan" }, res(stock.content, rejected)),
  );
  assert.deepEqual([plan?.answer, plan?.note], ["Plan rejected", null]);
  const denied = resolvedCard(tool(bash, res(`${stock.content}\n`, rejected)));
  assert.deepEqual([denied?.answer, denied?.note], ["Denied", null]);
  const quoted = `Do not stop. ${stock.content}`;
  assert.equal(resolvedCard(tool(bash, res(quoted, rejected)))?.note, quoted);
});

test("localAnswerFor finds a subagent step's answer by its bare tool_use id", () => {
  const answers = { toolu_1: { choice: "allow_once" as const } };
  const step = {
    id: "a1:toolu_1",
    seq: 1,
    parent: "k1",
    type: "notice" as const,
    text: "",
  };
  assert.equal(localAnswerFor(answers, step)?.choice, "allow_once");
  assert.equal(
    localAnswerFor(answers, { ...step, id: "toolu_1", parent: undefined })
      ?.choice,
    "allow_once",
  );
  assert.equal(
    localAnswerFor(answers, { ...step, parent: undefined }),
    undefined,
  );
  assert.equal(localAnswerFor(undefined, step), undefined);
});
