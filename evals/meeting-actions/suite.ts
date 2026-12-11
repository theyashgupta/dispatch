import { createHash } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { buildPastePrompt } from "../../src/server/services/orchestration/meeting-actions.js";
import type { CaseRun } from "../framework/runner.js";
import type { CaseScore } from "../framework/scorecard.js";

export const SUITE_NAME = "meeting-actions";
export const GOLDEN_DIR = path.join(import.meta.dirname, "golden");
export const BASELINE_PATH = path.join(
  import.meta.dirname,
  "baseline.scorecard.json",
);

export const meetingCaseSchema = z.strictObject({
  id: z.string().regex(/^[a-z-]+\/[a-z0-9-]+$/),
  path: z.string(),
  source: z.literal("hand-written"),
  meeting: z.string().min(1),
  me: z.string().min(1).optional(),
  notes: z.string().min(1),
  expected: z.strictObject({
    actions: z.array(
      z.strictObject({ match: z.string().min(1), due: z.string().nullable() }),
    ),
    count: z.strictObject({ min: z.number().int(), max: z.number().int() }),
    mustNot: z.array(z.string().min(1)),
  }),
});

export type MeetingCase = z.infer<typeof meetingCaseSchema>;

export interface DraftOutput {
  key: string;
  title: string;
  description: string;
}

/**
 * Lowercase text with no markdown emphasis, straight quotes and single spaces.
 */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[*_`]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True when the text holds one of the `|` separated alternatives of the pattern.
 */
export function matches(text: string, pattern: string): boolean {
  const haystack = normalize(text);
  return pattern.split("|").some((alt) => haystack.includes(normalize(alt)));
}

/**
 * Score one case with exact checks only: parse, count, owner, due date and no invented action.
 *
 * @remarks The owner and invented checks read only titles. A description quotes the notes, so it
 * can hold the action of another person with no fault of the model.
 */
export function scoreCase(
  item: MeetingCase,
  run: CaseRun<DraftOutput[]>,
): CaseScore {
  const base = {
    id: item.id,
    path: item.path,
    latencyMs: run.latencyMs,
  };
  if (run.error !== undefined || run.output === undefined) {
    const checks = {
      parse: false,
      count: false,
      owner: false,
      dueDate: false,
      noInvented: false,
    };
    return { ...base, pass: false, checks, error: run.error ?? "no output" };
  }
  const drafts = run.output;
  const { actions, count, mustNot } = item.expected;
  const isHit = (d: DraftOutput, match: string): boolean =>
    matches(d.title, match);
  const hits = actions.filter((a) => drafts.some((d) => isHit(d, a.match)));
  const checks = {
    parse: true,
    count: drafts.length >= count.min && drafts.length <= count.max,
    owner: hits.length >= Math.min(actions.length, count.min),
    dueDate: actions.every(
      (a) =>
        a.due === null ||
        drafts.some(
          (d) =>
            isHit(d, a.match) &&
            matches(`${d.title}\n${d.description}`, a.due ?? ""),
        ),
    ),
    noInvented: drafts.every(
      (d) =>
        actions.some((a) => isHit(d, a.match)) &&
        !mustNot.some((p) => matches(d.title, p)),
    ),
  };
  return {
    ...base,
    pass: Object.values(checks).every(Boolean),
    checks,
    output: drafts,
  };
}

/**
 * Short hash of the prompt template, from both identity branches with fixed inputs.
 */
export function promptHash(): string {
  const withMe = buildPastePrompt("<meeting>", "<notes>", "<me>");
  const withoutMe = buildPastePrompt("<meeting>", "<notes>");
  return createHash("sha256")
    .update(`${withMe}\n---\n${withoutMe}`)
    .digest("hex")
    .slice(0, 12);
}
