import { randomUUID } from "node:crypto";
import { EventEmitter, on } from "node:events";
import { CLAUDE_HOME_DIR } from "../../shared/config/index.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors/index.js";
import type {
  OpenInput,
  Provider,
  ProviderAdapter,
  ProviderSession,
  TurnDetails,
  TurnOptions,
} from "./types/index.js";
import {
  controlErrorLine,
  controlRequestLine,
  readAssistantModel,
  readContextWindow,
  type StreamFrame,
} from "./utils/index.js";

let controlSeq = 0;
function requestId() {
  return `dispatch-${++controlSeq}`;
}

class ConfigureError extends Error {
  override name = "ConfigureError";
}

export function createSessionProvider(adapter: ProviderAdapter): Provider {
  return {
    id: adapter.id,
    label: adapter.label,
    icon: adapter.icon,
    async detect() {
      const path = await adapter.detect();
      return {
        state: path === "claude" ? "not-installed" : "ready",
        version: null,
        tested: false,
      };
    },
    account: {
      identity: (dir) => adapter.account(dir),
      usage: () => Promise.resolve(null),
      loginHelp: "Run claude auth login.",
    },
    models: () => Promise.resolve(adapter.models()),
    commands: (cwd, runtime) => adapter.commands(cwd, undefined, runtime),
    open(input) {
      return new Promise((resolve) => resolve(openSession(adapter, input)));
    },
  };
}

type Finish = (error: string | null) => void;

/** Require all replies before changing options because folded turns can leave the current settings uncertain. */
function assertCanSend(
  turn: TurnOptions,
  current: TurnOptions,
  turns: readonly (Finish | null)[],
  pendingModels: number,
) {
  if (!turns.length && !pendingModels) return;
  const needsModel =
    turn.model !== null && (pendingModels > 0 || turn.model !== current.model);
  const needsEffort =
    turn.effort !== null &&
    (turn.effort !== current.effort || turns.some((finish) => finish !== null));
  if (needsModel || needsEffort)
    throw new ConfigureError("Wait for the previous turn or option change.");
}

function openSession(
  adapter: ProviderAdapter,
  input: OpenInput,
): ProviderSession {
  const { cwd, claude } = input;
  if (!claude) throw new Error("Claude launch arguments are required.");
  const { argv, env, terminal: launch } = claude;
  let nativeId = input.nativeId ?? "";
  const changes = new Map<string, Finish>();
  const turns: (Finish | null)[] = [];
  type CountedTurn = {
    turnId: string;
    source: "chat" | "auto" | "effort";
    cancelled: boolean;
  };
  const counted: CountedTurn[] = [];
  let seq = 0;
  let limited = false;

  function emit(details: TurnDetails) {
    if (!input.onEvent) return;
    const warnReaderFailure = () =>
      console.warn(`Provider event reader failed: ${details.type}`);
    try {
      const result = input.onEvent({
        seq: seq++,
        at: new Date().toISOString(),
        sessionId: input.sessionId,
        ...details,
      });
      void Promise.resolve(result).catch(warnReaderFailure);
    } catch {
      warnReaderFailure();
    }
  }

  function startHead(head: CountedTurn | undefined) {
    if (head)
      emit({
        turnId: head.turnId,
        type: "turn.started",
        source: head.source === "effort" ? "auto" : head.source,
      });
  }

  function enqueue(source: CountedTurn["source"]) {
    const turnId = randomUUID();
    counted.push({ turnId, source, cancelled: false });
    if (counted.length === 1) startHead(counted[0]);
    return turnId;
  }

  let assistantModel: string | undefined;
  const messageIds = new Set<string>();
  let sawModelStart = false;
  type PendingSend = { reject?: (error: ConfigureError) => void };
  let waiting: PendingSend | undefined;
  function cancelSend() {
    const pending = waiting;
    waiting = undefined;
    pending?.reject?.(new ConfigureError("Send cancelled."));
  }

  const frames = new EventEmitter();
  let ended = false;
  let closing = false;
  const proc = adapter.spawnStream(argv, { cwd, env }, (line) => {
    if (ended || closing) return;
    line = input.redactTools?.(line) ?? line;
    const frame = adapter.events(line, changes);
    assistantModel = readAssistantModel(line) ?? assistantModel;
    if (frame?.kind === "init") {
      if (frame.sessionId) nativeId = frame.sessionId;
      emit({ type: "session", nativeId: frame.sessionId, model: frame.model });
    } else if (frame?.kind === "models") {
      emit({ type: "session", models: frame.models });
    } else if (frame?.kind === "request") {
      emit({
        type: "request.opened",
        requestId: frame.requestId,
        toolName: frame.toolName,
        input: frame.input,
        suggestions: frame.suggestions,
        description: frame.description,
        toolUseId: frame.toolUseId,
      });
    } else if (frame?.kind === "cancel") {
      emit({ type: "request.resolved", requestId: frame.requestId });
    } else if (frame?.kind === "control_result") {
      const finish = changes.get(frame.requestId);
      changes.delete(frame.requestId);
      finish?.(frame.error);
    } else if (
      frame?.kind === "message_start" ||
      (frame?.kind === "usage" && frame.from === "start" && !frame.child)
    ) {
      if (frame.messageId !== "" && !messageIds.has(frame.messageId)) {
        messageIds.add(frame.messageId);
        sawModelStart = true;
        if (!counted.length) enqueue("auto");
      }
      emit({ turnId: counted[0]?.turnId, type: "chat", id: frame.messageId });
    } else if (frame?.kind === "answer") {
      emit({
        turnId: counted[0]?.turnId,
        type: "chat",
        text: frame.text,
        index: frame.index,
      });
    } else if (frame?.kind === "rate_limit" && frame.status === "rejected") {
      limited = true;
    } else if (frame?.kind === "result") {
      const skippedEffort =
        typeof turns[0] === "function" &&
        !frame.command &&
        (sawModelStart || frame.automatic === true);
      const finish = skippedEffort ? undefined : turns.shift();
      sawModelStart = false;
      if (!counted.length && !skippedEffort) enqueue("auto");
      const head = counted[0];
      const cancelled = head?.cancelled;
      const limit = limited;
      limited = false;
      if (head) head.cancelled = false;
      if (head && !(head.source === "effort" && skippedEffort)) {
        counted.shift();
        const next = counted[0];
        const contextMax = readContextWindow(line, assistantModel);
        const result = {
          turnId: head.turnId,
          type: "turn.ended" as const,
          code: frame.subtype,
          ...(finish && !turns.some((queued) => queued !== null)
            ? { settlesEffort: true }
            : {}),
          ...(frame.totalCostUsd === null
            ? {}
            : { costTotalUsd: frame.totalCostUsd }),
          ...(contextMax === null ? {} : { contextMax }),
        };
        if (!frame.isError || cancelled) {
          emit({
            ...result,
            status: frame.isError ? "cancelled" : "completed",
          });
        } else {
          emit({
            ...result,
            status: "failed",
            failure: {
              kind: limit ? "limit" : "other",
              code: frame.subtype,
              message: frame.text || frame.subtype,
              retry: limit
                ? "at"
                : frame.subtype === "error_max_budget_usd"
                  ? "no"
                  : "now",
            },
          });
        }
        startHead(next);
      }
      finish?.(
        frame.isError ? frame.text || frame.subtype || "Effort refused." : null,
      );
    } else if (frame?.kind === "unknown_request") {
      proc.write(
        controlErrorLine(frame.requestId, `unsupported: ${frame.subtype}`),
      );
      emit({ type: "session", refusedRequest: frame.subtype });
    }
    if (frame?.kind === "usage") {
      emit({
        type: "usage",
        from: frame.from,
        messageId: frame.messageId,
        model: frame.model,
        ...(frame.child === undefined ? {} : { child: frame.child }),
        usage: frame.usage,
      });
    }
    input.onLine?.(line, frame);
    if (frame) frames.emit("frame", frame);
  });
  void proc.exited.then((exit) => {
    if (input.redactTools) {
      if (exit.stderr) exit.stderr = input.redactTools(exit.stderr);
      if (exit.error) exit.error = input.redactTools(exit.error);
      if (exit.reason) exit.reason = input.redactTools(exit.reason);
    }
    ended = true;
    cancelSend();
    for (const finish of changes.values()) finish("Session closed.");
    for (const finish of turns) finish?.("Session closed.");
    turns.length = 0;
    changes.clear();
    const head = counted[0];
    counted.length = 0;
    if (head) {
      if (closing || head.cancelled) {
        emit({ turnId: head.turnId, type: "turn.ended", status: "cancelled" });
      } else {
        emit({
          turnId: head.turnId,
          type: "turn.ended",
          status: "failed",
          failure: {
            kind: "transport",
            code: exit.error ? "spawn_error" : "child_exit",
            message: exit.error || "Provider process exited.",
            retry: "now",
          },
        });
      }
    }
    frames.emit("end");
    input.onExit?.(exit);
  });

  function change(
    write: (finish: Finish) => void,
    pending?: PendingSend,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (pending) pending.reject = reject;
      write((error) =>
        error === null ? resolve() : reject(new ConfigureError(error)),
      );
    });
  }

  function setModel(model: string, pending?: PendingSend) {
    return change((finish) => {
      const id = requestId();
      changes.set(id, (error) => {
        if (!ended) input.onModel?.(model, error);
        finish(error);
      });
      proc.write(adapter.setModel(id, model));
    }, pending);
  }

  function setEffort(effort: string, pending?: PendingSend) {
    return change((finish) => {
      const message = `/effort ${effort}`;
      input.onEffort?.(message, effort);
      turns.push((error) => {
        if (!ended && !turns.some((queued) => queued !== null))
          input.onEffortResult?.(effort, error);
        finish(error);
      });
      proc.write(adapter.send(message));
      enqueue("effort");
    }, pending);
  }

  async function configure(turn: TurnOptions): Promise<TurnOptions> {
    if (ended || closing) throw new ConfigureError("Session closed.");
    const current = input.turn();
    const replies: Promise<void>[] = [];
    if (turn.model !== null && turn.model !== current.model)
      replies.push(setModel(turn.model));
    if (turn.effort !== null) replies.push(setEffort(turn.effort));
    await Promise.all(replies);
    return input.turn();
  }

  const session: ProviderSession = {
    get nativeId() {
      return nativeId;
    },
    events: {
      async *[Symbol.asyncIterator]() {
        if (ended) return;
        for await (const [frame] of on(frames, "frame", { close: ["end"] }))
          yield frame as StreamFrame;
      },
    },
    configure,
    async send(content, turn) {
      if (ended || closing) throw new ConfigureError("Session closed.");
      if (waiting) throw new ConfigureError("A send is waiting.");
      const pending: PendingSend = {};
      waiting = pending;
      try {
        let current = input.turn();
        assertCanSend(turn, current, turns, changes.size);
        if (turn.model !== null && turn.model !== current.model) {
          await setModel(turn.model, pending);
          if (waiting !== pending) throw new ConfigureError("Send cancelled.");
          current = input.turn();
        }
        if (turn.effort !== null && turn.effort !== current.effort) {
          await setEffort(turn.effort, pending);
          if (waiting !== pending) throw new ConfigureError("Send cancelled.");
        }
        if (proc.write(adapter.send(content)) === false)
          throw new ConfigureError("Session closed.");
        turns.push(null);
        return { turnId: enqueue("chat") };
      } finally {
        if (waiting === pending) waiting = undefined;
      }
    },
    answer(id, answer) {
      return new Promise<void>((resolve) => {
        const pending = input.lookup(id);
        if (!pending) throw new NotFoundError("unknown-request");
        const line = adapter.answer(pending, answer);
        if (line === null) {
          if (pending.view.kind === "permission" && answer.choice !== "answer")
            throw new ConflictError("invalid-answer");
          throw new ValidationError("invalid-answer");
        }
        proc.write(line);
        input.onAnswered?.(id);
        resolve();
      });
    },
    cancel() {
      if (counted[0]) counted[0].cancelled = true;
      cancelSend();
      proc.write(adapter.interrupt(requestId()));
      return Promise.resolve({ stopped: true, restoreText: null });
    },
    async history(cursor) {
      const file =
        nativeId &&
        (await adapter.history.resolvePath({
          cwd,
          configDir: env.CLAUDE_CONFIG_DIR ?? CLAUDE_HOME_DIR,
          claudeSessionId: nativeId,
          exact: true,
        }));
      const chunk =
        file &&
        (await adapter.history.readFrom(
          file,
          cursor?.offset ?? 0,
          1024 * 1024,
        ));
      if (!chunk) return { events: [], cursor: null };
      const mapper = adapter.history.mapper({ cwd, from: cursor?.state });
      const events = chunk.lines.flatMap((line) => mapper.push(line));
      return {
        events,
        cursor:
          chunk.nextOffset < chunk.size &&
          chunk.nextOffset > (cursor?.offset ?? 0)
            ? { offset: chunk.nextOffset, state: mapper.state() }
            : null,
      };
    },
    terminal() {
      if (!launch) return null;
      return adapter.tuiCommand({
        claudePath: launch.path,
        claudeArgs: launch.args,
        leadingArgs: adapter.resume(nativeId || undefined),
        settingsPath: launch.settingsPath,
        hooks: launch.hooks,
        configDir: launch.configDir,
      });
    },
    async close() {
      closing = true;
      cancelSend();
      await proc.stop();
    },
  };
  input.onOpen?.(session);
  proc.write(controlRequestLine(requestId(), "initialize"));
  return session;
}
