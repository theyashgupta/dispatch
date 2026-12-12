import { STREAM_ANSWER_MAX, type StreamAnswer } from "./stream-session.js";
import { questionAnswer } from "./stream-chat.js";
import type { QuestionItem } from "./transcript-events.js";

export interface QuestionDraft {
  step: number;
  picks: Readonly<Record<string, readonly string[]>>;
  others: Readonly<Record<string, string>>;
}

export type PanelKey = { kind: "pick"; index: number } | { kind: "send" };

export const EMPTY_DRAFT: QuestionDraft = { step: 0, picks: {}, others: {} };

export const OTHER_FILES_REFUSAL =
  "Files can't go with an answer. Remove them to answer.";
export const ANSWER_TOO_LONG = `This answer is too long. It can be at most ${STREAM_ANSWER_MAX.toLocaleString("en-US")} characters.`;
export const OTHER_LENGTH_REFUSAL = `An answer can be at most ${STREAM_ANSWER_MAX.toLocaleString("en-US")} characters.`;

function without<T>(
  record: Readonly<Record<string, T>>,
  key: string,
): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

/**
 * The draft after a click or number key on an option.
 *
 * @remarks A single-select pick drops a typed answer to the same question, because only one of them
 * can be the answer. A multi-select pick toggles and keeps the typed answer.
 */
export function pickOption(
  draft: QuestionDraft,
  q: QuestionItem,
  option: string,
): QuestionDraft {
  if (!q.multiSelect) {
    return {
      ...draft,
      picks: { ...draft.picks, [q.question]: [option] },
      others: without(draft.others, q.question),
    };
  }
  const current = draft.picks[q.question] ?? [];
  const next = current.includes(option)
    ? current.filter((o) => o !== option)
    : [...current, option];
  return { ...draft, picks: { ...draft.picks, [q.question]: next } };
}

/** The draft with a typed answer to one question; a single-select pick of it is dropped. */
export function setOther(
  draft: QuestionDraft,
  q: QuestionItem,
  text: string,
): QuestionDraft {
  const typed = text.trim();
  return {
    ...draft,
    picks: q.multiSelect ? draft.picks : without(draft.picks, q.question),
    others:
      typed === ""
        ? without(draft.others, q.question)
        : { ...draft.others, [q.question]: typed },
  };
}

/** Whether a question has a pick or a typed answer, so its step can move on. */
export function stepReady(draft: QuestionDraft, q: QuestionItem): boolean {
  return (
    (draft.picks[q.question] ?? []).length > 0 ||
    (draft.others[q.question] ?? "") !== ""
  );
}

/**
 * Whether the picks and the typed answer of a question join to more than the server takes.
 *
 * @remarks The server refuses an answer over the cap, so the panel blocks it instead of cutting it.
 */
export function stepTooLong(draft: QuestionDraft, q: QuestionItem): boolean {
  const answer = questionAnswer([q], draft.picks, draft.others);
  return (
    answer?.choice === "answer" &&
    (answer.answers[q.question]?.length ?? 0) > STREAM_ANSWER_MAX
  );
}

/**
 * The next draft and, on the last step, the answer to send.
 *
 * @remarks A step without a pick or a typed answer, or with a joined answer over the cap, does not
 * move, so Enter never sends a partial or cut answer.
 */
export function advance(
  draft: QuestionDraft,
  questions: readonly QuestionItem[],
): { draft: QuestionDraft; answer: StreamAnswer | null } {
  const q = questions.at(draft.step);
  if (q === undefined || !stepReady(draft, q) || stepTooLong(draft, q)) {
    return { draft, answer: null };
  }
  if (draft.step < questions.length - 1) {
    return { draft: { ...draft, step: draft.step + 1 }, answer: null };
  }
  return {
    draft,
    answer: questionAnswer(questions, draft.picks, draft.others),
  };
}

/** The draft one step back, or the same draft on the first step. */
export function back(draft: QuestionDraft): QuestionDraft {
  return draft.step === 0 ? draft : { ...draft, step: draft.step - 1 };
}

/**
 * The panel action of a key press, or null when the panel leaves the key alone.
 *
 * @remarks Arrow keys are left to the option group, which moves the focus between options itself.
 */
export function panelKey(key: string, optionCount: number): PanelKey | null {
  if (key === "Enter") return { kind: "send" };
  const index = /^[1-9]$/.test(key) ? Number(key) - 1 : -1;
  return index >= 0 && index < optionCount ? { kind: "pick", index } : null;
}

/** Why the chat input cannot send its text as the typed answer, or null when it can. */
export function otherRefusal(text: string, fileCount: number): string | null {
  if (fileCount > 0) return OTHER_FILES_REFUSAL;
  return text.trim().length > STREAM_ANSWER_MAX ? OTHER_LENGTH_REFUSAL : null;
}
