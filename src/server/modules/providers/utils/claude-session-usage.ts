import type { SessionUsage } from "../../../../shared/session-usage.js";

const ASSISTANT_LINE = /"type"\s*:\s*"assistant"/;
type Row = Record<string, unknown>;
type TranscriptUsagePatch = Partial<
  Pick<
    SessionUsage,
    "tokens" | "model" | "branch" | "folder" | "permissionMode"
  >
> & { at?: string };

function record(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parse(line: string): Row | null {
  try {
    const row: unknown = JSON.parse(line);
    return record(row) ? row : null;
  } catch {
    return null;
  }
}
function mainModel(row: Row): string | null {
  if (
    row.type !== "assistant" ||
    row.isSidechain === true ||
    row.parent_tool_use_id != null ||
    !record(row.message)
  )
    return null;
  const model = row.message.model;
  return typeof model === "string" && model !== "" && model !== "<synthetic>"
    ? model
    : null;
}
/** A subagent can finish after the main assistant and use a different model. */
export function readAssistantModel(line: string): string | null {
  if (!line.includes('"model"') || !ASSISTANT_LINE.test(line)) return null;
  const row = parse(line);
  return row && mainModel(row);
}
function count(n: unknown): number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0;
}
function mode(value: unknown): SessionUsage["permissionMode"] {
  switch (value) {
    case "default":
      return "ask";
    case "auto":
    case "acceptEdits":
    case "plan":
      return value;
    case "bypassPermissions":
      return "skip";
    default:
      return null;
  }
}
/** A metadata line can update the session without changing its token counts. */
export function readTranscriptUsage(
  line: string,
  known?: Pick<SessionUsage, "startedAt" | "folder" | "branch">,
): TranscriptUsagePatch | null {
  const needsMetadata =
    (!known?.startedAt && line.includes('"timestamp"')) ||
    (!known?.folder && line.includes('"cwd"')) ||
    (!known?.branch && line.includes('"gitBranch"'));
  if (
    !needsMetadata &&
    !line.includes('"permission-mode"') &&
    !(line.includes('"usage"') && ASSISTANT_LINE.test(line))
  )
    return null;
  const row = parse(line);
  if (!row || row.isSidechain === true || row.parent_tool_use_id != null)
    return null;
  const patch: TranscriptUsagePatch = {};
  if (row.type === "assistant") {
    const model = mainModel(row);
    if (!model || !record(row.message) || !record(row.message.usage))
      return null;
    const usage = row.message.usage;
    if (
      typeof usage.input_tokens !== "number" ||
      count(usage.input_tokens) !== usage.input_tokens
    )
      return null;
    patch.model = model;
    patch.tokens = {
      input: usage.input_tokens,
      cacheRead: count(usage.cache_read_input_tokens),
      cacheWrite: count(usage.cache_creation_input_tokens),
      output: count(usage.output_tokens),
    };
  }
  if (row.type === "permission-mode")
    patch.permissionMode = mode(row.permissionMode);
  if (
    typeof row.timestamp === "string" &&
    Number.isFinite(Date.parse(row.timestamp))
  )
    patch.at = row.timestamp;
  if (typeof row.cwd === "string" && row.cwd) patch.folder = row.cwd;
  if (typeof row.gitBranch === "string" && row.gitBranch)
    patch.branch = row.gitBranch;
  return Object.keys(patch).length ? patch : null;
}
/** Only the main model determines the window when several models share a result. */
export function readContextWindow(
  line: string,
  model?: string | null,
): number | null {
  if (!line.includes('"modelUsage"')) return null;
  const row = parse(line);
  if (row?.type !== "result" || !record(row.modelUsage)) return null;
  let largest = 0;
  for (const [id, usage] of Object.entries(row.modelUsage)) {
    if (!record(usage)) continue;
    const size = count(usage.contextWindow);
    if (id === model && size > 0) return size;
    largest = Math.max(largest, size);
  }
  return largest || null;
}
