import type { SteerResult } from "../../../shared/chat-queue.js";
import { cardContext, type CardContext } from "./codex-context.service.js";
import { randomUUID } from "node:crypto";
import type { SessionModelOption } from "../../../shared/session-model.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors/index.js";
import { CodexClient } from "./codex-client.service.js";
import { codexHistory, codexRecord } from "./codex-record.service.js";
import type {
  CodexCallbacks,
  OpenInput,
  ProviderSession,
  TurnDetails,
} from "./types/index.js";
import {
  failure,
  sessionTransition,
  type CodexFailure,
  type CodexId,
} from "./utils/index.js";

type Client = Pick<
  CodexClient,
  | "connect"
  | "close"
  | "startThread"
  | "resumeThread"
  | "listTurns"
  | "startTurn"
  | "steerTurn"
  | "interruptTurn"
  | "answer"
> &
  Partial<Pick<CodexClient, "revertThread">>;
interface Server {
  readonly command?: readonly [string, ...string[]];
  start(key: string): Promise<{ socketPath: string }>;
  stop(key: string): Promise<void>;
}
export interface SessionDependencies {
  server?: Server;
  client?: (path: string, callbacks: CodexCallbacks) => Client;
}

export async function openCodexSession(
  { mcp, ...input }: OpenInput,
  deps: SessionDependencies,
  makeServer: () => Promise<Server>,
  available: boolean,
  models: () => SessionModelOption[] | undefined,
): Promise<ProviderSession> {
  const { cwd, sessionId } = input;
  const chosen = input.turn().model;
  const target = { provider: "codex", cwd, model: chosen, available };
  const transition = sessionTransition(
    input.nativeId ? { ...target, live: false } : null,
    target,
  );
  if (transition === "reject")
    throw failure("other", "not-available", "Codex is unavailable.");
  const server = deps.server ?? (await makeServer());
  let paginated: boolean | undefined;
  let nativeId = input.nativeId ?? "";
  let client: Client;
  let recorder: ReturnType<typeof codexRecord.open>;
  let opening = true;
  let lost: CodexFailure | undefined;
  let initial: Extract<TurnDetails, { type: "session" }> | undefined;
  let closed = false;
  let closing = Promise.resolve();
  let seq = 0;
  let active: string | undefined;
  let pending: (() => void)[] | undefined;
  const steers = new Map<string, (result: SteerResult) => void>();
  function settleSteer(id: string, result: SteerResult) {
    const finish = steers.get(id);
    steers.delete(id);
    finish?.(result);
  }
  function endSteers() {
    for (const id of steers.keys()) settleSteer(id, "unknown");
  }
  let interrupts = 0;
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const requests = new Map<string, CodexId>();
  let requestId: CodexId | undefined;

  function emit(event: TurnDetails, transportFailure = false) {
    if (opening) {
      if (event.type === "session") initial = event;
      return;
    }
    if (event.type === "turn.started") {
      active = event.turnId;
      if (event.source === "terminal") event = { ...event, source: "auto" };
    } else if (event.type !== "session") {
      if (!active || event.turnId !== active) return;
      if (event.type === "turn.ended") {
        if (closed || transportFailure) {
          event = { ...event };
          delete event.code;
        }
        if (event.status === "cancelled") interrupts++;
        endSteers();
        active = undefined;
        requests.clear();
        stopping = false;
        clearTimeout(timer);
        timer = undefined;
      } else if (event.type === "request.opened" && requestId !== undefined)
        requests.set(event.requestId, requestId);
      else if (event.type === "request.resolved")
        requests.delete(event.requestId);
    }
    try {
      const result = input.onEvent?.({
        ...event,
        sessionId,
        seq: seq++,
        at: new Date().toISOString(),
      });
      void Promise.resolve(result).catch(() =>
        console.warn("Codex event reader failed."),
      );
    } catch {
      console.warn("Codex event reader failed.");
    }
  }
  async function dispose() {
    try {
      recorder?.close();
    } finally {
      client?.close();
      await server.stop(sessionId);
    }
  }
  function close(error?: CodexFailure) {
    if (closed) return closing;
    closed = true;
    endSteers();
    clearTimeout(timer);
    const reason =
      error ?? failure("transport", "closed", "Codex session closed.");
    if (!error) recorder.cancel();
    recorder.onFailure?.(reason);
    closing = dispose().finally(() =>
      input.onExit?.({
        code: null,
        signal: null,
        ...(error && { reason: error.message }),
      }),
    );
    return closing;
  }
  function fail(error: CodexFailure) {
    if (opening) lost = error;
    else
      void close(error).catch(() =>
        console.warn("Cannot close Codex session."),
      );
  }
  function interrupt() {
    if (!active || timer || closed) return;
    const id = active;
    recorder.cancel();
    function failed() {
      if (active === id && !closed)
        fail(failure("transport", "interrupt", "Cannot stop the Codex turn."));
    }
    timer = setTimeout(failed, 10000);
    try {
      void client.interruptTurn(nativeId, id).catch(failed);
    } catch {
      failed();
    }
  }
  function receive(apply: () => void) {
    if (pending) pending.push(apply);
    else apply();
  }
  function confirmItem(item: unknown) {
    if (
      item &&
      typeof item === "object" &&
      "type" in item &&
      item.type === "userMessage" &&
      "clientId" in item &&
      typeof item.clientId === "string"
    )
      settleSteer(item.clientId, "delivered");
  }
  const callbacks: CodexCallbacks = {
    onFailure: fail,
    onNotification: (message) =>
      receive(() => {
        const { method, params } = message;
        if (active && params.threadId === nativeId) {
          if (
            (method === "item/started" || method === "item/completed") &&
            params.turnId === active
          )
            confirmItem(params.item);
          if (method === "turn/completed") {
            const turn = params.turn;
            if (
              turn &&
              typeof turn === "object" &&
              "id" in turn &&
              turn.id === active &&
              "items" in turn &&
              Array.isArray(turn.items)
            )
              turn.items.forEach(confirmItem);
          }
        }
        recorder?.onNotification?.(message);
      }),
    onRequest: (message) =>
      receive(() => {
        requestId = message.id;
        try {
          recorder?.onRequest?.(message);
        } finally {
          requestId = undefined;
        }
      }),
  };
  try {
    const { socketPath } = await server.start(sessionId);
    client =
      deps.client?.(socketPath, callbacks) ??
      new CodexClient(socketPath, callbacks);
    await client.connect();
    if (transition === "restart_and_resume") {
      recorder = codexRecord.open(
        nativeId,
        emit,
        input.cardRepos !== undefined,
      );
      const result = await client.resumeThread(
        nativeId,
        "ask",
        cwd,
        undefined,
        mcp,
      );
      if (result.thread.historyMode)
        paginated = result.thread.historyMode === "paginated";
      if (result.thread.id !== nativeId)
        throw new Error("Codex resumed a different thread.");
      recorder.onReply?.("thread/resume", result);
      const stale = new Set<string>();
      await recorder.fill({
        async listTurns(id, cursor) {
          const page = await client.listTurns(id, cursor);
          for (const turn of page.data)
            if (turn.status === "inProgress" && typeof turn.id === "string")
              stale.add(turn.id);
          return page;
        },
      });
      for (const id of stale) {
        try {
          await client.interruptTurn(nativeId, id);
        } catch (error) {
          if ((error as CodexFailure)?.kind === "transport") throw error;
        }
      }
    } else {
      const result = await client.startThread(
        cwd,
        chosen ?? undefined,
        ...(mcp ? [mcp] : []),
      );
      nativeId = result.thread.id;
      paginated = result.thread.historyMode !== "legacy";
      recorder = codexRecord.open(
        nativeId,
        emit,
        input.cardRepos !== undefined,
      );
      recorder.onReply?.("thread/start", result);
    }
    if (lost) throw lost;
    const session: ProviderSession = {
      paginated,
      /**
       * A retry after a failed local write can find the turn already removed.
       * @remarks Adapted from T3 Code CodexThreadRevert.revertCodexThreadAfterTurn.
       */
      async revert(beforeTurnId) {
        function assertIdle() {
          if (closed || active || pending)
            throw new ConflictError("session-busy");
        }
        assertIdle();
        if (paginated === false || !client.revertThread)
          throw new ConflictError("rewind-legacy", {
            message:
              "This thread uses older history. Start a new chat to edit sent messages.",
          });
        const visited = new Set<string>();
        let cursor: string | undefined;
        for (;;) {
          const page = await client.listTurns(nativeId, cursor);
          assertIdle();
          if (page.data.some((turn) => turn.id === beforeTurnId)) {
            await client.revertThread(nativeId, beforeTurnId);
            return;
          }
          if (page.nextCursor == null) return;
          if (visited.has(page.nextCursor))
            throw new Error("Could not read the full turn history. Try again.");
          visited.add(page.nextCursor);
          cursor = page.nextCursor;
        }
      },
      nativeId,
      events: {
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: true, value: undefined }),
        }),
      },
      terminal: () =>
        input.cardRepos === undefined || closed || !nativeId || !server.command
          ? null
          : {
              argv: [
                ...server.command,
                "resume",
                nativeId,
                "--remote",
                "unix://" + socketPath,
              ],
              env: {},
            },
      close: () => close(),
      configure(options) {
        return new Promise((resolve) => {
          if (options.model !== null) input.onModel?.(options.model, null);
          resolve(options);
        });
      },
      answer(id, answer) {
        return new Promise<void>((resolve) => {
          const key = requests.get(id);
          if (key === undefined) throw new NotFoundError("unknown-request");
          if (answer.choice !== "allow_once" && answer.choice !== "deny")
            throw new ConflictError("invalid-answer");
          client.answer(key, {
            decision: answer.choice === "allow_once" ? "accept" : "decline",
          });
          requests.delete(id);
          input.onAnswered?.(id);
          resolve();
        });
      },
      cancel() {
        if (active || pending) {
          interrupts++;
          stopping = true;
          interrupt();
        }
        return Promise.resolve({ stopped: true, restoreText: null });
      },
      get canSteer() {
        return !!active && !closed && !stopping && !requests.size;
      },
      steer(id, text, finish) {
        if (!active || !session.canSteer)
          throw new ConflictError("steer-refused");
        if (steers.has(id)) return;
        const expected = active;
        const beforeStop = interrupts;
        let outcome: SteerResult | undefined;
        function report(result: SteerResult) {
          if (outcome === "delivered" || outcome === result) return;
          outcome = result;
          finish(result);
        }
        steers.set(id, report);
        void client.steerTurn(nativeId, expected, text, id).then(
          (reply) => {
            if (reply?.turnId !== expected) report("unknown");
          },
          (error: unknown) => {
            const declined =
              error instanceof Error &&
              "kind" in error &&
              error.kind !== "transport" &&
              (error.message === "no active turn to steer" ||
                error.message === "cannot steer a review turn" ||
                error.message === "cannot steer a compact turn" ||
                /^expected active turn id `[^`]+` but found `[^`]+`$/.test(
                  error.message,
                ));
            if (declined && !closed && beforeStop === interrupts) {
              steers.delete(id);
              report("declined");
            } else report("unknown");
          },
        );
      },
      async send(content, turn) {
        if (closed || pending || active)
          throw new ConflictError("Codex session is closed or busy.");
        const queue: (() => void)[] = [];
        pending = queue;
        try {
          const text =
            typeof content === "string"
              ? content
              : content
                  .map((block) => {
                    if (block.type === "image")
                      throw new ValidationError(
                        "Codex does not accept images.",
                      );
                    return block.text;
                  })
                  .join("\n");
          const current = input.turn();
          const model = turn.model ?? current.model;
          const effort = turn.effort ?? current.effort;
          const known = models()?.find((option) => option.value === model);
          const extra: [approval?: undefined, context?: CardContext] =
            input.cardRepos
              ? [undefined, await cardContext(cwd, input.cardRepos)]
              : [];
          if (closed) throw new ConflictError("Codex session is closed.");
          if (stopping) throw new ConflictError("Codex turn was stopped.");
          const result = await client.startTurn(
            nativeId,
            text,
            "ask",
            cwd,
            model,
            effort !== null && known && !known.efforts.includes(effort)
              ? null
              : effort,
            ...extra,
          );
          if (closed) throw new ConflictError("Codex session is closed.");
          recorder.onReply?.("turn/start", result, nativeId);
          recorder.onNotification?.({
            method: "turn/started",
            params: { threadId: nativeId, turn: result.turn },
          });
          if (stopping) interrupt();
          return { turnId: result.turn.id };
        } catch (error) {
          if (!closed && !active) {
            const reason =
              error instanceof Error &&
              "kind" in error &&
              "retry" in error &&
              "code" in error
                ? (error as CodexFailure)
                : error instanceof ValidationError
                  ? failure("other", "invalid-content", error.message)
                  : failure(
                      "other",
                      "turn-start",
                      "Cannot start the Codex turn.",
                    );
            const { kind, code, message, retry } = reason;
            const transport = kind === "transport";
            if (!transport) pending = undefined;
            const turnId = randomUUID();
            emit({ type: "turn.started", source: "chat", turnId });
            if (stopping)
              emit(
                {
                  type: "turn.ended",
                  turnId,
                  status: "cancelled",
                  undelivered: true,
                  code: "interrupted",
                },
                transport,
              );
            else
              emit(
                {
                  type: "turn.ended",
                  turnId,
                  status: "failed",
                  undelivered: true,
                  code,
                  failure: { kind, code, message, retry },
                },
                transport,
              );
            if (transport)
              await close(reason).catch(() =>
                console.warn("Cannot close Codex session."),
              );
          }
          throw error;
        } finally {
          if (pending === queue) {
            pending = undefined;
            if (!active) stopping = false;
          }
          for (const apply of queue) apply();
        }
      },
      async history(cursor) {
        const file = await codexHistory.resolvePath({
          cwd,
          configDir: "",
          claudeSessionId: nativeId,
          exact: true,
        });
        const offset = cursor?.offset ?? 0;
        const chunk =
          file && (await codexHistory.readFrom(file, offset, 1024 * 1024));
        if (!chunk) return { events: [], cursor: null };
        const mapper = codexHistory.mapper({ cwd, from: cursor?.state });
        const events = new Set(
          chunk.lines.flatMap((line) => mapper.push(line)),
        );
        return {
          events: [...events],
          cursor:
            chunk.nextOffset < chunk.size && chunk.nextOffset > offset
              ? { offset: chunk.nextOffset, state: mapper.state() }
              : null,
        };
      },
    };
    input.onOpen?.(session);
    opening = false;
    emit({
      ...(initial ?? { type: "session", nativeId }),
      ...(chosen !== null && { model: chosen }),
    });
    return session;
  } catch (error) {
    await dispose();
    throw error;
  }
}
