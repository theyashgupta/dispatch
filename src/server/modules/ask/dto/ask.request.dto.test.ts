import assert from "node:assert/strict";
import { test } from "node:test";
import { ASK_LIMITS } from "../../../../shared/types.js";
import { askSchema } from "./ask.request.dto.js";

const turn = (text = "t") => ({ role: "user", text });

test("askSchema accepts each limit and trims the question", () => {
  const result = askSchema.safeParse({
    question: ` ${"q".repeat(ASK_LIMITS.question)} `,
    history: Array.from({ length: ASK_LIMITS.turns }, () =>
      turn("t".repeat(ASK_LIMITS.turnText)),
    ),
  });
  assert.equal(result.success, true);
  assert.equal(result.data?.question, "q".repeat(ASK_LIMITS.question));
});

test("askSchema rejects each bad body with invalid ask", () => {
  const bad: unknown[] = [
    undefined,
    [],
    {},
    { question: "   ", history: [] },
    { question: "q".repeat(ASK_LIMITS.question + 1), history: [] },
    { question: 7, history: [] },
    { question: "q" },
    { question: "q", history: "h" },
    {
      question: "q",
      history: Array.from({ length: ASK_LIMITS.turns + 1 }, () => turn()),
    },
    { question: "q", history: [{ role: "system", text: "t" }] },
    { question: "q", history: [turn("t".repeat(ASK_LIMITS.turnText + 1))] },
    { question: "q", history: [null] },
  ];
  for (const input of bad) {
    const result = askSchema.safeParse(input);
    assert.equal(result.success, false, JSON.stringify(input));
    assert.equal(result.error?.issues[0]?.message, "invalid ask");
  }
});
