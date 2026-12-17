import test from "node:test";
import assert from "node:assert/strict";
import { holdQuestionSchema } from "./questions.request.dto.js";

const BODY = {
  hook_event_name: "PreToolUse",
  tool_name: "AskUserQuestion",
  tool_use_id: "toolu_01",
  tool_input: {
    questions: [{ question: "Which?", options: [{ label: "A" }], extra: 1 }],
    metadata: { source: "x" },
  },
};
const withQuestion = (question: unknown) => ({
  ...BODY,
  tool_input: { questions: [{ question }] },
});
const code = (body: unknown) => {
  const parsed = holdQuestionSchema.safeParse(body);
  return parsed.success ? null : parsed.error.issues[0]?.message;
};

void test("the tool input keeps every field, because Claude gets it back with the answers", () => {
  assert.deepEqual(holdQuestionSchema.parse(BODY).tool_input, BODY.tool_input);
});

void test("each field has its own code and the tool name fails first", () => {
  const cases: [unknown, string][] = [
    [{}, "invalid-tool-name"],
    [{ ...BODY, tool_name: "Bash" }, "invalid-tool-name"],
    [{ ...BODY, tool_name: "ExitPlanMode" }, "invalid-tool-name"],
    [{ ...BODY, tool_use_id: undefined }, "invalid-tool-use-id"],
    [{ ...BODY, tool_use_id: "a b" }, "invalid-tool-use-id"],
    [{ ...BODY, tool_use_id: "x".repeat(129) }, "invalid-tool-use-id"],
    [{ ...BODY, tool_input: undefined }, "invalid-tool-input"],
    [{ ...BODY, tool_input: "x" }, "invalid-tool-input"],
    [{ ...BODY, tool_input: { questions: [] } }, "invalid-tool-input"],
    [withQuestion(""), "invalid-tool-input"],
    [withQuestion(7), "invalid-tool-input"],
  ];
  for (const [body, want] of cases) {
    assert.equal(code(body), want, JSON.stringify(body));
  }
});

void test("the question, the question count and the whole input are capped", () => {
  assert.equal(code(withQuestion("q".repeat(8192))), null);
  assert.equal(code(withQuestion("q".repeat(8193))), "invalid-tool-input");
  const many = (n: number) => ({
    ...BODY,
    tool_input: {
      questions: Array.from({ length: n }, () => ({ question: "q" })),
    },
  });
  assert.equal(code(many(16)), null);
  assert.equal(code(many(17)), "invalid-tool-input");
  assert.equal(
    code({
      ...BODY,
      tool_input: { ...BODY.tool_input, pad: "p".repeat(256 * 1024) },
    }),
    "invalid-tool-input",
  );
});

void test("only the permission event accepts a command, within the byte limit", () => {
  const permission = {
    hook_event_name: "PermissionRequest",
    tool_name: "Bash",
    cwd: "/work",
    tool_input: { command: "ls" },
  };
  assert.deepEqual(holdQuestionSchema.parse(permission), permission);
  assert.equal(
    code({ ...permission, tool_input: { command: "é".repeat(132 * 1024) } }),
    "invalid-tool-input",
  );
  assert.ok(code({ ...permission, hook_event_name: "Stop" }));
  assert.ok(code({ ...permission, hook_event_name: "PreToolUse" }));
  assert.ok(code({ ...permission, cwd: undefined }));
});
