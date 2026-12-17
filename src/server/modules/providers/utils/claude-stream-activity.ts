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
  | { kind: "block_delta"; index: number; json: string }
  | { kind: "block_stop"; index: number }
  | { kind: "tool_result"; toolUseIds: string[] };

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string =>
  typeof value === "string" ? value : "";

/**
 * Read the activity part of one stream-json line of Claude: a content block start, an input
 * delta, a block stop, or the tool results of a user message. Null for any other line.
 *
 * @remarks A `tool_use` block starts with an empty input that arrives as `input_json_delta`
 * pieces, so a reader gets the whole input only at the block stop.
 */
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

/** The live label of a running tool: its name and the first line of its main input, cut at 80 characters. */
export function toolActivityLabel(name: string, input: Json): string {
  const arg = SUMMARY_KEYS.map((key) => str(input[key])).find((v) => v !== "");
  const line = arg?.trim().split("\n", 1)[0]?.trim() ?? "";
  if (line === "") return name;
  return `${name} · ${line.length > INPUT_MAX ? line.slice(0, INPUT_MAX - 1) + "…" : line}`;
}
