import { toolWork } from "./claude-stream-activity.js";
import type {
  ActivityItem,
  SessionActivity,
} from "../../../../shared/session-activity.js";

const SPINNER_ROW = /^[✻✽✶✳✢·]\s+(.+?)…\s*(?:\((.*)\))?\s*$/;
const MODEL_ROW =
  /^(?:[●⏺]| )\s+([A-Z]\w*ing using [A-Z][\w.-]*(?: [\w.-]+){0,3})(?<![.!?:,;])\s*$/;
const MODEL_ROW_MAX = 40;
const RESULT_ROW = /^\s*⎿/;
const TOOL_ROW = /^(?:[●⏺]| )\s+([\w.:-]+)\((.*?)\)?\s*$/;
const WRAPPED_ROW = /^\s{4,}\S/;
const BLOCK_ROW = /^[●⏺]\s/;
const USER_ROW = /^\s*❯(?!\s*\d+\.)\s*\S/;
const RULE_ROW = /^\s*─{3,}/;
const PROMPT_ROW = /^\s*❯/;
const RUNNING_ROW = /^\s*⎿\s+Running…/;
const LIVE_TRAILER_ROW =
  /^\s*(?:…\s*\+\d+ lines? )?\((?:(\d+)m\s*)?(?:(\d+)s)?\s*·/;
const BACKGROUND_HINT_ROW = /^\s*\(ctrl\+b\b.*run in background\)/;
const TRAILER_ROW = /^\s*(?:…\s*\+\d+ lines? \(|\(ctrl\+)/;
const OUTPUT_MAX = 8;
const LABEL_MAX = 80;

function lastIndex<T>(
  items: readonly T[],
  test: (item: T, i: number) => boolean,
): number {
  for (let i = items.length - 1; i >= 0; i--) if (test(items[i], i)) return i;
  return -1;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function spinnerItem(match: RegExpMatchArray): ActivityItem {
  const parts = (match[2] ?? "").split("·").map((p) => p.trim());
  const tokens = parts.find((p) => /tokens?\b/.test(p));
  const item: ActivityItem = { kind: "status", label: match[1].trim() };
  if (tokens) item.detail = tokens.replace(/^[↑↓]\s*/, "");
  if (parts.includes("thinking")) item.thinking = true;
  return item;
}

function toolItem(
  match: RegExpMatchArray,
  below: readonly string[],
  now: Date,
): ActivityItem {
  const output = below
    .slice(
      Math.max(
        0,
        below.findIndex((l) => RESULT_ROW.test(l)),
      ),
    )
    .filter(
      (l) =>
        !RUNNING_ROW.test(l) &&
        !TRAILER_ROW.test(l) &&
        !LIVE_TRAILER_ROW.test(l),
    )
    .map((l) => l.replace(/^\s*⎿\s?/, "").trim())
    .filter((l) => l !== "")
    .slice(-OUTPUT_MAX);
  const input = match[2].trim();
  const item: ActivityItem = {
    kind: "tool",
    label: clip(input ? `${match[1]} · ${input}` : match[1], LABEL_MAX),
  };
  item.work = toolWork(item.label);
  const elapsed = below
    .map((l) => LIVE_TRAILER_ROW.exec(l))
    .find((m) => m && (m[1] ?? m[2]));
  if (elapsed) {
    const seconds = Number(elapsed[1] ?? 0) * 60 + Number(elapsed[2] ?? 0);
    item.startedAt = new Date(now.getTime() - seconds * 1000).toISOString();
  }
  if (output.length > 0) item.detail = output.join("\n");
  return item;
}

/**
 * Read the live activity (spinner word, model work, running tool) from the plain text of a pane.
 *
 * @remarks Returns null when the pane shows no spinner and no running tool. The region read ends above the input box, so a draft in the composer never hides the rows above it. The elapsed time is not parsed, the client counts it.
 */
export function readPaneActivity(
  pane: string,
  now: Date,
): SessionActivity | null {
  let lines = pane.split("\n").map((l) => l.trimEnd());
  const box = lastIndex(
    lines,
    (l, i) =>
      RULE_ROW.test(l) &&
      PROMPT_ROW.test(lines.slice(i + 1).find((n) => n.trim() !== "") ?? ""),
  );
  if (box >= 0) lines = lines.slice(0, box);
  const start = lastIndex(lines, (l) => USER_ROW.test(l));
  lines = lines.slice(start + 1);

  const spinnerAt = lastIndex(lines, (l) => SPINNER_ROW.test(l));
  const spinner = spinnerAt >= 0 ? SPINNER_ROW.exec(lines[spinnerAt]) : null;
  const blocks = lines.flatMap((l, i) =>
    BLOCK_ROW.test(l) ||
    MODEL_ROW.test(l) ||
    (TOOL_ROW.test(l) &&
      RESULT_ROW.test(
        lines.slice(i + 1).find((n) => !WRAPPED_ROW.test(n)) ?? "",
      ))
      ? [i]
      : [],
  );
  const lastBlock = blocks.at(-1);
  const items: ActivityItem[] = [];

  if (lastBlock !== undefined) {
    const tool = TOOL_ROW.exec(lines[lastBlock]);
    const end = spinnerAt > lastBlock ? spinnerAt : lines.length;
    const below = lines.slice(lastBlock + 1, end);
    const model = MODEL_ROW.exec(lines[lastBlock]);
    if (
      model &&
      spinner &&
      model[1].length <= MODEL_ROW_MAX &&
      !below.some((l) => RESULT_ROW.test(l))
    ) {
      items.push({ kind: "model", label: model[1] });
    }
    const running =
      below.some(
        (l) =>
          RUNNING_ROW.test(l) ||
          LIVE_TRAILER_ROW.test(l) ||
          BACKGROUND_HINT_ROW.test(l),
      ) ||
      (spinner && !below.some((l) => RESULT_ROW.test(l)));
    if (tool && running) {
      items.unshift(toolItem(tool, below, now));
    }
  }
  if (spinner) items.push(spinnerItem(spinner));
  return items.length > 0 ? { items, at: now.toISOString() } : null;
}
