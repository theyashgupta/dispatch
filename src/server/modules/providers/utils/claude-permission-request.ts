import { createHash } from "node:crypto";
import type { RequestOption } from "../../../../shared/stream-session.js";
import { PAUSE_TOOL_NAMES } from "../../../shared/config/index.js";

interface ToolCall {
  tool_name?: unknown;
  tool_input?: unknown;
  agent_id?: unknown;
}

/** Identify a tool call across its events; `PermissionRequest` carries no `tool_use_id`. */
export function permissionCall(body: ToolCall | undefined): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        body?.agent_id ?? null,
        body?.tool_name ?? null,
        body?.tool_input ?? null,
      ]),
    )
    .digest("hex");
}

export interface PermissionAsk {
  toolName: string;
  input: Record<string, unknown>;
  folder: string;
  call: string;
  terminalOnly?: true;
}

/** Keep subagent prompts in the terminal and leave pause tools to their own panels. */
export function readPermissionHook(
  body: unknown,
  mode: "answer" | "include-terminal" = "answer",
): PermissionAsk | null {
  if (!body || typeof body !== "object") return null;
  const event = body as Record<string, unknown>;
  const { agent_id, tool_name, tool_input, cwd, hook_event_name } = event;
  if (
    hook_event_name !== "PermissionRequest" ||
    (agent_id != null && mode === "answer") ||
    typeof tool_name !== "string" ||
    !tool_name ||
    PAUSE_TOOL_NAMES.has(tool_name) ||
    typeof cwd !== "string" ||
    !tool_input ||
    typeof tool_input !== "object" ||
    Array.isArray(tool_input)
  )
    return null;
  return {
    toolName: tool_name,
    input: tool_input as Record<string, unknown>,
    folder: cwd,
    call: permissionCall(event),
    ...(agent_id != null ? { terminalOnly: true as const } : {}),
  };
}

/** Approval requires a complete input. Only the stream can grant a session rule. */
export function permissionOptions({
  source,
  canAllowSession,
  tooLong,
}: {
  source: "stream" | "hook";
  canAllowSession: boolean;
  tooLong: boolean;
}): RequestOption[] {
  const options: RequestOption[] = [];
  if (!tooLong) {
    options.push({
      id: "allow_once",
      kind: "allow",
      scope: "once",
      label: "Allow once",
    });
    if (source === "stream" && canAllowSession)
      options.push({
        id: "allow_session",
        kind: "allow",
        scope: "session",
        label: "Allow for this session",
      });
  }
  options.push({ id: "deny", kind: "deny", scope: "once", label: "Deny" });
  return options;
}

/** A hook decision must leave the original input, session rules and running turn alone. */
export function permissionHookReply(
  decision: { behavior: "allow" } | { behavior: "deny"; message: string },
) {
  return {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision:
        decision.behavior === "allow"
          ? { behavior: "allow" }
          : { behavior: "deny", message: decision.message },
    },
  } as const;
}
