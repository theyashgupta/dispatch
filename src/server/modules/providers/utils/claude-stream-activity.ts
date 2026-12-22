import type {
  ActivityItem,
  ToolWork,
} from "../../../../shared/session-activity.js";

type Json = Record<string, unknown>;

const SUMMARY_KEYS = [
  "description",
  "command",
  "file_path",
  "notebook_path",
  "pattern",
  "url",
  "query",
];
const BLOCKS = ["thinking", "text", "tool_use", "server_tool_use"] as const;
const INPUT_MAX = 80;

export type StreamBlockKind = (typeof BLOCKS)[number] | "other";

export type StreamActivityEvent =
  | {
      kind: "block_start";
      index: number;
      block: StreamBlockKind;
      id: string;
      name: string;
      input: Json;
    }
  | { kind: "answer"; index: number; text: string }
  | { kind: "block_delta"; index: number; json: string }
  | { kind: "block_stop"; index: number }
  | { kind: "tool_result"; toolUseIds: string[] };

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string =>
  typeof value === "string" ? value : "";

/** A `tool_use` block starts with an empty input that arrives as `input_json_delta` pieces, so a reader gets the whole input only at the block stop. */
export function readStreamActivity(raw: unknown): StreamActivityEvent | null {
  if (!isObject(raw)) return null;
  if (raw.type === "user") {
    const message = isObject(raw.message) ? raw.message : {};
    const blocks = Array.isArray(message.content) ? message.content : [];
    const toolUseIds = blocks
      .filter((b): b is Json => isObject(b) && b.type === "tool_result")
      .map((b) => str(b.tool_use_id));
    return toolUseIds.length === 0 ? null : { kind: "tool_result", toolUseIds };
  }
  const event = raw.type === "stream_event" ? raw.event : null;
  if (!isObject(event) || typeof event.index !== "number" || event.index < 0)
    return null;
  const index = event.index;
  if (
    event.type === "content_block_delta" &&
    isObject(event.delta) &&
    event.delta.type === "text_delta"
  ) {
    const text = str(event.delta.text);
    return raw.parent_tool_use_id == null && text
      ? { kind: "answer", index, text }
      : null;
  }
  if (event.type === "content_block_start" && isObject(event.content_block)) {
    const block = event.content_block;
    const type = str(block.type);
    return {
      kind: "block_start",
      index,
      block: BLOCKS.find((b) => b === type) ?? "other",
      id: str(block.id),
      name: str(block.name),
      input: isObject(block.input) ? block.input : {},
    };
  }
  if (event.type === "content_block_stop") return { kind: "block_stop", index };
  if (
    event.type === "content_block_delta" &&
    isObject(event.delta) &&
    event.delta.type === "input_json_delta"
  )
    return { kind: "block_delta", index, json: str(event.delta.partial_json) };
  return null;
}

export function toolActivityLabel(name: string, input: Json): string {
  const kind = workKind(name);
  const command = kind === "command" ? str(input.command).trim() : "";
  const path =
    kind === "read" || kind === "edit"
      ? str(input.file_path) || str(input.notebook_path)
      : "";
  const arg =
    command ||
    path ||
    SUMMARY_KEYS.map((key) => str(input[key])).find((v) => v !== "");
  const line = arg?.trim().split("\n", 1)[0]?.trim() ?? "";
  if (line === "") return name;
  return `${name} · ${line.length > INPUT_MAX ? line.slice(0, INPUT_MAX - 1) + "…" : line}`;
}

function workKind(name: string): ToolWork["kind"] | undefined {
  switch (name) {
    case "Bash":
      return "command";
    case "Read":
      return "read";
    case "Edit":
    case "Update":
    case "Write":
    case "MultiEdit":
    case "NotebookEdit":
      return "edit";
    default:
      return undefined;
  }
}

export function toolWork(label: string): ToolWork | undefined {
  const separator = label.indexOf(" · ");
  const kind = workKind(separator < 0 ? label : label.slice(0, separator));
  return kind
    ? { kind, input: separator < 0 ? "" : label.slice(separator + 3) }
    : undefined;
}

export interface LiveTurn {
  tokens: number;
  thinking: boolean;
  blocks: Map<number, { id: string; name: string; json: string }>;
  models: Map<number, string>;
  tools: Map<string, { label: string; startedAt: string }>;
}

export function newLiveTurn(): LiveTurn {
  return {
    tokens: 0,
    thinking: false,
    blocks: new Map(),
    models: new Map(),
    tools: new Map(),
  };
}

const tokenText = (n: number): string | undefined =>
  n <= 0
    ? undefined
    : `${n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`} tokens`;

/**
 * Fold one activity event of the stream into the live turn.
 *
 * @remarks A server tool (the advisor) is model work, not a tool the user runs, so it becomes a model line. A tool starts when its block starts, so that time is its `startedAt`.
 */
export function foldStreamActivity(
  live: LiveTurn,
  event: StreamActivityEvent,
  now: Date,
): void {
  if (event.kind === "block_start") {
    live.thinking = event.block === "thinking";
    if (event.block !== "server_tool_use") live.models.clear();
    if (event.block === "server_tool_use" || event.block === "tool_use") {
      live.blocks.set(event.index, {
        id: event.id,
        name: event.name,
        json: "",
      });
    }
    if (event.block === "server_tool_use") {
      live.models.set(
        event.index,
        event.name === "advisor"
          ? "Advising"
          : event.name.charAt(0).toUpperCase() + event.name.slice(1),
      );
    } else if (event.block === "tool_use") {
      live.tools.set(event.id, {
        label: toolActivityLabel(event.name, event.input),
        startedAt: now.toISOString(),
      });
    }
  } else if (event.kind === "block_delta") {
    const block = live.blocks.get(event.index);
    if (block) block.json += event.json;
  } else if (event.kind === "block_stop") {
    const block = live.blocks.get(event.index);
    live.blocks.delete(event.index);
    const tool = block && live.tools.get(block.id);
    if (block && tool) {
      try {
        const input: unknown = JSON.parse(block.json);
        if (isObject(input)) tool.label = toolActivityLabel(block.name, input);
      } catch {}
    }
  } else if (event.kind === "tool_result") {
    for (const id of event.toolUseIds) live.tools.delete(id);
  }
}

export function liveActivityItems(live: LiveTurn): ActivityItem[] {
  const status: ActivityItem = { kind: "status", label: "Working" };
  const detail = tokenText(live.tokens);
  if (detail !== undefined) status.detail = detail;
  if (live.thinking) status.thinking = true;
  return [
    status,
    ...[...live.models.values()].map((label) => ({
      kind: "model" as const,
      label,
    })),
    ...[...live.tools.values()].map(({ label, startedAt }) => ({
      kind: "tool" as const,
      label,
      work: toolWork(label),
      startedAt,
    })),
  ];
}
