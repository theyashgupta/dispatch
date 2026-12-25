import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Duplex } from "node:stream";
import { spawnPiped } from "../shared/exec/index.js";
import { decodeFrames, encodeFrame } from "../modules/providers/index.js";

interface Options {
  path?: string;
  version?: string;
  mode?: string;
  approval?: boolean;
  missing?: string;
  hold?: string;
  dropTmp?: boolean;
  turns?: Record<string, unknown>[];
}
interface Call {
  method: string;
  id?: number;
  params?: Record<string, unknown>;
}
const [approval, resolved] = JSON.parse(
  readFileSync(
    new URL("./fixtures/codex-events.json", import.meta.url),
    "utf8",
  ),
) as [
  { method: string; id: number; params: { threadId: string; turnId: string } },
  { method: string },
];
export async function fakeCodex(options: Options = {}) {
  const path =
    options.path ?? resolve(".cx-" + randomUUID().slice(0, 12) + ".sock");
  const server = createServer();
  const peers = new Map<Duplex, string>();
  const received: Call[] = [];
  const answers: unknown[] = [];
  const open = new Map<string, number>();
  const policies = new Map<string, Record<string, unknown>>();
  let policy: unknown;
  let next = 0;
  let pong: () => void;
  let disconnected: (() => void) | undefined;
  function send(peer: Duplex, message: object) {
    peer.write(encodeFrame(1, Buffer.from(JSON.stringify(message))));
  }
  function broadcast(message: object, thread?: string) {
    for (const [peer, id] of peers)
      if (thread === undefined || thread === id) send(peer, message);
  }
  function handle(peer: Duplex, call: Call) {
    const { method, id, params = {} } = call;
    if (method === undefined) {
      answers.push(call);
      const thread = peers.get(peer);
      if (thread && id !== undefined && open.get(thread) === id) {
        open.delete(thread);
        broadcast(
          { ...resolved, params: { threadId: thread, requestId: id } },
          thread,
        );
      }
      return;
    }
    received.push(call);
    if (id === undefined || method === options.hold) return;
    if (method === options.missing) {
      send(peer, { id, error: { code: -32601, message: "Missing method" } });
      return;
    }
    if (
      (method === "account/rateLimits/read" &&
        options.mode === "limits-error") ||
      (method === "model/list" &&
        options.mode === "models-error" &&
        params.cursor)
    ) {
      send(peer, { id, error: { code: -32600, message: "Unavailable" } });
      return;
    }
    const threadId =
      typeof params.threadId === "string"
        ? params.threadId
        : approval.params.threadId;
    const reply = (result: object) => send(peer, { id, result });
    if (method === "initialize") {
      const version = options.version ?? "0.178.0";
      reply(version ? { userAgent: "dispatch/" + version + " (test)" } : {});
      return;
    }
    if (method === "account/read")
      return reply({
        requiresOpenaiAuth: true,
        account:
          options.mode === "logout"
            ? null
            : {
                type: "chatgpt",
                email: "test@example.org",
                planType: "plus",
                workspaceName: null,
                token: "private",
              },
        userId: "private",
        workspaceRouting: null,
      });
    if (method === "account/rateLimits/read") {
      const empty = options.mode === "many";
      return reply({
        ordinaryUsageAllowed: empty ? null : false,
        accountId: "private",
        rateLimits: {
          rateLimitReachedType: empty ? null : "rate_limit_reached",
          primary: empty
            ? null
            : { windowDurationMins: 10080, usedPercent: 1, resetsAt: 1 },
          secondary: empty
            ? null
            : { windowDurationMins: 300, usedPercent: 100, resetsAt: null },
        },
      });
    }
    if (method === "model/list") {
      const page = Number(params.cursor ?? 1);
      const model = {
        id: "m" + page,
        displayName: "Model " + page,
        hidden: false,
        isDefault: page === 1,
        defaultReasoningEffort: "low",
        supportedReasoningEfforts: ["low", "high"].map((reasoningEffort) => ({
          reasoningEffort,
          description: "",
        })),
      };
      return reply({
        data: [model, { ...model, hidden: true, id: "hidden" }],
        nextCursor:
          options.mode === "many" || page === 1 ? String(page + 1) : null,
      });
    }
    if (method === "thread/turns/list" && options.turns)
      return reply({ data: options.turns, nextCursor: null });
    peers.set(peer, threadId);
    if (
      method === "thread/start" ||
      (method === "thread/resume" && params.sandbox === "read-only")
    )
      policies.set(threadId, { type: "readOnly", networkAccess: false });
    if (method === "thread/settings/update")
      policies.set(threadId, params.sandboxPolicy as Record<string, unknown>);
    if (
      method === "thread/resume" &&
      options.dropTmp &&
      policies.get(threadId)?.type === "workspaceWrite"
    ) {
      policies.set(threadId, {
        ...policies.get(threadId),
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      });
    }
    policy = policies.get(threadId);
    if (method === "turn/start" && options.approval && !open.has(threadId))
      open.set(threadId, ++next);
    if (open.has(threadId)) {
      const message = {
        ...approval,
        id: open.get(threadId),
        params: { ...approval.params, threadId },
      };
      if (method === "thread/resume") send(peer, message);
      if (method === "turn/start") broadcast(message, threadId);
    }
    if (method === "turn/start")
      reply({ turn: { id: approval.params.turnId } });
    else if (method === "turn/steer") reply({ turnId: params.expectedTurnId });
    else if (method === "thread/settings/update") reply({});
    else reply({ thread: { id: threadId }, sandbox: policy });
  }
  server.on("upgrade", (req, peer, head) => {
    const accept = createHash("sha1")
      .update(
        req.headers["sec-websocket-key"] +
          "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
      )
      .digest("base64");
    peer.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
        accept +
        "\r\n\r\n",
    );
    peers.set(peer, "");
    const read = decodeFrames(true);
    function receive(bytes: Buffer) {
      for (const { opcode, payload } of read(bytes)) {
        if (opcode === 1) handle(peer, JSON.parse(payload.toString()) as Call);
        if (opcode === 8) peer.end(encodeFrame(8, payload));
        if (opcode === 10 && payload.toString() === "ping") pong();
      }
    }
    peer.on("close", () => {
      peers.delete(peer);
      if (!peers.size) disconnected?.();
    });
    peer.on("error", () => peer.destroy());
    peer.on("end", () => peer.end());
    peer.on("data", receive);
    receive(head);
  });
  await new Promise<void>((done, reject) => {
    server.once("error", reject);
    server.listen(path, done);
  });
  function drop() {
    for (const peer of peers.keys()) peer.destroy();
  }
  return {
    path,
    received,
    answers,
    broadcast,
    drop,
    get policy() {
      return policy;
    },
    disconnected: () =>
      new Promise<void>((done) => {
        if (peers.size) disconnected = done;
        else done();
      }),
    ping: () =>
      new Promise<void>((done) => {
        pong = done;
        for (const peer of peers.keys())
          peer.write(encodeFrame(9, Buffer.from("ping")));
      }),
    close() {
      drop();
      server.close();
    },
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const mode = process.argv[2];
  if (process.argv.at(-1) === "--version") {
    process.stdout.write(
      "codex-cli " + (mode === "exit-old" ? "0.99.0" : "0.178.0") + "\n",
    );
    process.exit(0);
  }
  const listen = process.argv.find((arg) => arg.startsWith("unix://"));
  if (!listen) throw new Error("Missing socket path");
  if (process.argv[2] === "helper") {
    const helper = spawnPiped(process.execPath, [
      "-e",
      'process.on("SIGTERM",()=>{}); process.stdout.write("ready"); setTimeout(()=>{},15000)',
    ]);
    await new Promise<void>((resolve, reject) => {
      helper.once("error", reject);
      helper.once("exit", () =>
        reject(new Error("The helper exited before startup.")),
      );
      helper.stdout?.once("data", () => resolve());
    });
    writeFileSync(process.argv[3], String(helper.pid));
  }

  if (
    mode !== "helper" &&
    mode !== "app-server" &&
    process.argv[3] !== "app-server"
  )
    appendFileSync(process.argv[3], String(process.pid) + "\n");
  if (mode === "exit-old" || mode === "crash") process.exit(1);
  await fakeCodex({
    mode,
    version: mode === "old" ? "0.99.0" : mode === "new" ? "0.179.0" : undefined,
    missing: mode === "missing" ? "model/list" : undefined,
    hold: mode === "hold" ? "account/read" : undefined,
    path: listen.slice(7),
    approval: true,
    dropTmp: true,
  });
}
