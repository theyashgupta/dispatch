import type { StreamAnswer } from "../../../../shared/stream-session.js";
import type {
  ChatEvent,
  ChatEventBody,
  QuestionItem,
  UserDecision,
} from "../../../../shared/transcript-events.js";
import { toolRowLabel } from "./chat-groups.js";

type ToolEvent = Extract<ChatEventBody, { type: "tool" }>;

export interface ResolvedAnswerLine {
  question: string;
  answer: string;
}

export interface ResolvedCard {
  kind: "permission" | "question" | "plan";
  asked: string;
  answer: string;
  tone: "ok" | "error";
  lines: ResolvedAnswerLine[];
  note: string | null;
}

const DECISION_LABEL: Record<UserDecision, string> = {
  allow_once: "Allowed once",
  allow_session: "Allowed for this session",
  deny: "Denied",
};

const CLI_STOCK_REJECTION =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";

/**
 * The text as a user's note, or null when it is empty after trimming or is the CLI stock rejection.
 *
 * @remarks The stock sentence is matched whole, so a real note that quotes part of it still shows.
 */
function nonEmpty(text: string | undefined): string | null {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" || trimmed === CLI_STOCK_REJECTION ? null : trimmed;
}

/**
 * The picked answer of each question, read from an AskUserQuestion result.
 *
 * @remarks The result reads like `Your questions have been answered: "Pick a color"="Red". ...`.
 * Each question is found by its own known text, so an answer that holds commas or quotes still
 * reads whole up to the closing quote before the next question or the end. A question not found is left out.
 */
export function parseQuestionAnswers(
  text: string,
  questions: readonly QuestionItem[],
): ResolvedAnswerLine[] {
  const lines: ResolvedAnswerLine[] = [];
  for (const { question } of questions) {
    const key = `"${question}"="`;
    const start = text.indexOf(key);
    if (start < 0) continue;
    const from = start + key.length;
    const rest = text.slice(from);
    const close = /"(?=\. |\.?$|, "|\s*$)/.exec(rest);
    lines.push({
      question,
      answer: close === null ? rest : rest.slice(0, close.index),
    });
  }
  return lines;
}

/** The answer lines from a local answer, in the order of the questions. */
function localLines(
  questions: readonly QuestionItem[],
  answers: Readonly<Record<string, string>>,
): ResolvedAnswerLine[] {
  return questions
    .filter((q) => answers[q.question] !== undefined)
    .map((q) => ({ question: q.question, answer: answers[q.question] }));
}

/** The card of a question tool, from its result or else the local answer. */
function questionCard(
  questions: readonly QuestionItem[],
  result: ToolEvent["result"],
  local: StreamAnswer | undefined,
): ResolvedCard | null {
  const asked = questions.length === 1 ? "Question" : "Questions";
  const base = { kind: "question" as const, asked };
  if (result !== undefined) {
    if (result.decision === "deny" || result.isError) {
      return {
        ...base,
        answer: "Denied",
        tone: "error",
        lines: [],
        note: nonEmpty(result.text),
      };
    }
    const lines = parseQuestionAnswers(result.text, questions);
    return {
      ...base,
      answer: "Answered",
      tone: "ok",
      lines,
      note: lines.length === 0 ? nonEmpty(result.text) : null,
    };
  }
  if (local?.choice === "answer") {
    return {
      ...base,
      answer: "Answered",
      tone: "ok",
      lines: localLines(questions, local.answers),
      note: null,
    };
  }
  if (local?.choice === "deny") {
    return {
      ...base,
      answer: "Denied",
      tone: "error",
      lines: [],
      note: nonEmpty(local.message),
    };
  }
  return null;
}

/** The card of a plan tool, from its result or else the local answer. */
function planCard(
  result: ToolEvent["result"],
  local: StreamAnswer | undefined,
): ResolvedCard | null {
  const rejected = (note: string | null): ResolvedCard => ({
    kind: "plan",
    asked: "Plan",
    answer: "Plan rejected",
    tone: "error",
    lines: [],
    note,
  });
  const approved: ResolvedCard = {
    kind: "plan",
    asked: "Plan",
    answer: "Plan approved",
    tone: "ok",
    lines: [],
    note: null,
  };
  if (result !== undefined) {
    return result.decision === "deny" || result.isError
      ? rejected(nonEmpty(result.text))
      : approved;
  }
  if (local === undefined || local.choice === "answer") return null;
  return local.choice === "deny" ? rejected(nonEmpty(local.message)) : approved;
}

/**
 * The answered card of a tool event, or null when the user did not answer a prompt for it.
 *
 * @remarks The transcript wins over the local answer, which only bridges the time until the result
 * with its decision lands.
 */
export function resolvedCard(
  event: ToolEvent,
  local?: StreamAnswer,
): ResolvedCard | null {
  if (event.detail.kind === "question") {
    return questionCard(event.detail.questions, event.result, local);
  }
  if (event.detail.kind === "plan") return planCard(event.result, local);
  const decision =
    event.result?.decision ??
    (local === undefined || local.choice === "answer"
      ? undefined
      : local.choice);
  if (decision === undefined) return null;
  const reason =
    decision !== "deny"
      ? null
      : event.result?.decision === "deny"
        ? nonEmpty(event.result.text)
        : local?.choice === "deny"
          ? nonEmpty(local.message)
          : null;
  return {
    kind: "permission",
    asked: toolRowLabel(event),
    answer: DECISION_LABEL[decision],
    tone: decision === "deny" ? "error" : "ok",
    lines: [],
    note: reason,
  };
}

/**
 * The local answer of a tool event, looked up by the tool_use id the prompt carried.
 *
 * @remarks A subagent step's id is `<agentId>:<tool_use id>`, while the prompt names the bare tool_use id.
 */
export function localAnswerFor(
  answers: Readonly<Record<string, StreamAnswer>> | undefined,
  event: ChatEvent,
): StreamAnswer | undefined {
  if (answers === undefined) return undefined;
  const own = answers[event.id];
  if (own !== undefined || event.parent === undefined) return own;
  return answers[event.id.slice(event.id.indexOf(":") + 1)];
}
