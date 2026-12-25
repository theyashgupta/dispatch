import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { once } from "node:events";
import { ToolRegistry, clearToolFiles } from "./registry.service.js";
import { callTool, type HistoryReader } from "./tools.service.js";

const limit = 64 * 1024;
const tools = [
  {
    name: "capabilities",
    description: "List ready providers and their models.",
  },
  {
    name: "read_history",
    description: "Read the history of this chat across providers.",
  },
].map((tool) => ({
  ...tool,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
  },
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
}));

type CallAction = "wait" | "call_status" | "cancel_call";
interface DelegationPort {
  allowed(chatId: string): boolean;
  delegate(
    chatId: string,
    request: string | number,
    task: string,
    model?: string,
  ): Promise<unknown>;
  read(chatId: string, name: CallAction, callId: string): Promise<unknown>;
  clear(): void;
}

const stringInput = { type: "string", minLength: 1 };
const delegationTools = [
  {
    name: "delegate",
    description:
      "Ask Codex to work in this folder. Returns the result or a running call after 45 seconds.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", enum: ["codex"] },
        task: stringInput,
        model: stringInput,
      },
      required: ["to", "task"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: true,
    },
  },
  ...[
    {
      name: "wait",
      description:
        "Wait up to 45 seconds for a call. A timeout leaves the call running.",
    },
    {
      name: "call_status",
      description: "Read the current call result immediately.",
    },
    {
      name: "cancel_call",
      description: "Stop a running call and keep its chat.",
    },
  ].map((tool) => ({
    ...tool,
    inputSchema: {
      type: "object",
      properties: { callId: stringInput },
      required: ["callId"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: tool.name !== "cancel_call",
      destructiveHint: tool.name === "cancel_call",
      openWorldHint: false,
    },
  })),
];

function delegationRequest(
  port: DelegationPort,
  chatId: string,
  id: string | number,
  name: unknown,
  args: unknown,
) {
  if (!object(args) || !port.allowed(chatId)) return;
  if (name === "delegate") {
    const { to, task, model } = args;
    if (
      to !== "codex" ||
      typeof task !== "string" ||
      !task.trim() ||
      (model !== undefined && (typeof model !== "string" || !model.trim())) ||
      Object.keys(args).some((key) => !["to", "task", "model"].includes(key))
    )
      return;
    return () => port.delegate(chatId, id, task, model);
  }
  const { callId } = args;
  if (
    (name === "wait" || name === "call_status" || name === "cancel_call") &&
    typeof callId === "string" &&
    callId.trim() &&
    Object.keys(args).length === 1
  )
    return () => port.read(chatId, name, callId);
}

let active: { registry: ToolRegistry; stop: () => void } | undefined;

export function issueChatTools(owner: string, key: string, provider: string) {
  if (
    key !== "chat:" + owner ||
    (provider !== "claude" && provider !== "codex")
  )
    return;
  try {
    return active?.registry.issue(owner, provider);
  } catch {
    console.warn("Cannot issue chat tools.");
  }
}

export function revokeChatTools(owner: string) {
  active?.registry.revoke(owner);
}

const reading = new Set<string>();

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  registry: ToolRegistry,
  readHistory: HistoryReader,
  delegation?: DelegationPort,
) {
  function finish(status: number, body?: unknown) {
    res.statusCode = status;
    if (body !== undefined) res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  }
  if (req.headers.host !== registry.host || req.headers.origin !== undefined)
    return finish(403);
  const header = req.headers.authorization;
  const chatId = registry.resolve(header);
  if (!chatId || !header) return finish(401);
  if (!registry.allow(chatId)) return finish(429);
  if (req.url !== "/mcp") return finish(404);
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return finish(405);
  }
  if (
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
      req.headers["content-type"] ?? "",
    )
  )
    return finish(415);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(chunk)) return finish(400);
    size += chunk.length;
    if (size > limit) {
      req.resume();
      return finish(413);
    }
    chunks.push(chunk);
  }
  if (registry.resolve(header) !== chatId) return finish(401);
  let msg: unknown;
  try {
    msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return finish(400, {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
  }
  if (!object(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string")
    return finish(400, {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid request" },
    });
  const { id, method, params } = msg;
  if (id === undefined && method.startsWith("notifications/"))
    return finish(202);
  if (typeof id !== "number" && typeof id !== "string") return finish(400);
  const result = (value: unknown) =>
    finish(200, { jsonrpc: "2.0", id, result: value });
  const error = (code: number, message: string) =>
    finish(200, { jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize": {
      const version = object(params) ? params.protocolVersion : undefined;
      return result({
        protocolVersion:
          version === "2025-03-26" || version === "2025-06-18"
            ? version
            : "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "dispatch", version: "1.0.0" },
      });
    }
    case "ping":
      return result({});
    case "tools/list":
      return result({
        tools: delegation?.allowed(chatId)
          ? [...tools, ...delegationTools]
          : tools,
      });
    case "tools/call": {
      if (
        !object(params) ||
        Object.keys(params).some(
          (key) => !["name", "arguments", "_meta"].includes(key),
        )
      )
        return error(-32602, "Invalid tool or arguments");
      const { name, arguments: args } = params;
      const history = name === "read_history";
      const run =
        history || name === "capabilities"
          ? args === undefined || (object(args) && !Object.keys(args).length)
            ? () => callTool(name, chatId, readHistory)
            : undefined
          : delegation && delegationRequest(delegation, chatId, id, name, args);
      if (!run) return error(-32602, "Invalid tool or arguments");
      if (history && (reading.has(chatId) || reading.size >= 4))
        return result({
          isError: true,
          content: [{ type: "text", text: "History read is busy." }],
        });
      if (history) reading.add(chatId);
      try {
        const value = await run();
        const text = typeof value === "string" ? value : JSON.stringify(value);
        if (registry.resolve(header) !== chatId) return finish(401);
        return result({
          ...(name === "delegate" &&
            typeof value === "string" && { isError: true }),
          content: [{ type: "text", text }],
        });
      } catch {
        if (registry.resolve(header) !== chatId) return finish(401);
        return result({
          isError: true,
          content: [{ type: "text", text: "Tool unavailable." }],
        });
      } finally {
        if (history) reading.delete(chatId);
      }
    }
    default:
      return error(-32601, "Method not found");
  }
}

export async function startToolServer(
  enabled: boolean,
  readHistory: HistoryReader,
  delegation?: DelegationPort,
) {
  active?.stop();
  try {
    clearToolFiles();
  } catch {
    console.warn("Cannot remove stale chat tool files.");
    return () => {};
  }
  if (!enabled) return () => {};
  const fallback = process.env.NO_PROXY ?? process.env.no_proxy ?? "";
  for (const key of ["NO_PROXY", "no_proxy"]) {
    const value = (process.env[key] ??= fallback);
    if (value.trim() === "*") continue;
    if (!value.split(",").some((item) => item.trim() === "127.0.0.1"))
      process.env[key] = value ? value + ",127.0.0.1" : "127.0.0.1";
  }
  let registry: ToolRegistry | undefined;
  let stopped = false;
  const server = createServer(
    { joinDuplicateHeaders: true, connectionsCheckingInterval: 5000 },
    (req, res) => {
      if (!registry) {
        res.statusCode = 503;
        res.end();
        return;
      }
      void handle(req, res, registry, readHistory, delegation).catch(() => {
        res.statusCode = 500;
        res.end();
      });
    },
  );
  server.maxConnections = 64;
  server.headersTimeout = 10000;
  server.requestTimeout = 30000;
  function stop() {
    if (stopped) return;
    stopped = true;
    if (active?.registry === registry) active = undefined;
    registry?.clear();
    delegation?.clear();
    registry = undefined;
    server.close();
    server.closeAllConnections();
  }
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing tool server address.");
    registry = new ToolRegistry(`127.0.0.1:${address.port}`);
    active = { registry, stop };
    server.on("error", stop);
  } catch {
    stop();
    console.warn("Chat tools are unavailable.");
  }
  return stop;
}
