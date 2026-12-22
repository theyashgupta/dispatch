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
  TurnOptions,
} from "./types/index.js";
import {
  controlErrorLine,
  controlRequestLine,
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
        state: path === "claude" ? "missing" : "available",
        version: null,
        tested: false,
      };
    },
    account: {
      identity: (dir) => adapter.account(dir),
      loginHelp: "Run claude auth login.",
    },
    models: () => Promise.resolve(adapter.models()),
    commands: (cwd, runtime) => adapter.commands(cwd, undefined, runtime),
    open(input) {
      return new Promise((resolve) => resolve(openSession(adapter, input)));
    },
  };
}

function openSession(
  adapter: ProviderAdapter,
  input: OpenInput,
): ProviderSession {
  const { cwd, env } = input;
  let nativeId = input.nativeId ?? "";
  let { model, effort } = input.turn;
  const permissionPolicy = Object.freeze([...input.turn.permissionPolicy]);
  const changes = new Map<
    string,
    { model: string; finish: (error: string | null) => void }
  >();
  const frames = new EventEmitter();
  let ended = false;
  let closing = false;
  const proc = adapter.spawnStream(input.argv, { cwd, env }, (line) => {
    if (ended || closing) return;
    const frame = adapter.events(line, changes);
    if (frame?.kind === "init") {
      if (frame.sessionId) nativeId = frame.sessionId;
      if (frame.model !== null) model = frame.model;
    } else if (frame?.kind === "control_result") {
      const change = changes.get(frame.requestId);
      if (change) {
        changes.delete(frame.requestId);
        if (frame.error === null) model = change.model;
        change.finish(frame.error);
        input.onModel?.(change.model, frame.error);
      }
    } else if (frame?.kind === "unknown_request") {
      proc.write(
        controlErrorLine(frame.requestId, `unsupported: ${frame.subtype}`),
      );
    }
    input.onLine?.(line, frame);
    if (frame) frames.emit("frame", frame);
  });
  void proc.exited.then((exit) => {
    ended = true;
    for (const change of changes.values()) change.finish("Session closed.");
    changes.clear();
    frames.emit("end");
    input.onExit?.(exit);
  });

  function configure(turn: TurnOptions): Promise<TurnOptions> {
    if (ended || closing)
      return Promise.reject(new ConfigureError("Session closed."));
    const accepted = {
      model: turn.model ?? model,
      effort: turn.effort ?? effort,
      permissionPolicy,
    };
    let result = Promise.resolve(accepted);
    if (turn.model !== null && turn.model !== model) {
      const id = requestId();
      const next = turn.model;
      result = new Promise((resolve, reject) => {
        changes.set(id, {
          model: next,
          finish: (error) =>
            error === null
              ? resolve(accepted)
              : reject(new ConfigureError(error)),
        });
      });
      proc.write(adapter.setModel(id, next));
    }
    if (turn.effort !== null) {
      effort = turn.effort;
      const message = `/effort ${effort}`;
      input.onEffort?.(message);
      proc.write(adapter.send(message));
    }
    return result;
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
    send(content, turn) {
      const result = configure(
        turn.effort === effort ? { ...turn, effort: null } : turn,
      );
      const turnId = randomUUID();
      if (!ended && !closing) proc.write(adapter.send(content));
      return result.then(() => ({ turnId }));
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
      const launch = input.terminal;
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
      await proc.stop();
    },
  };
  input.onOpen?.(session);
  proc.write(controlRequestLine(requestId(), "initialize"));
  return session;
}
