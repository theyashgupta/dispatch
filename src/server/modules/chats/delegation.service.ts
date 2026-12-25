import { hash, randomUUID } from "node:crypto";
import { HttpError } from "../../shared/errors/index.js";
import { maskHistorySecrets } from "../../shared/utils/index.js";
import type { TurnEvent } from "../providers/index.js";

export interface DelegatedChat {
  id: string;
  parent: { chatId: string; turnId: string };
  task: string;
  model?: string;
  signal: AbortSignal;
}

type State = "running" | "failed" | "completed" | "cancelled" | "unknown";

interface Result {
  callId: string;
  state: State;
  text: string;
  denied: string[];
  filesChanged: string[];
  usage: Record<string, number>;
}

function empty(callId: string, state: State): Result {
  return {
    callId,
    state,
    text: "",
    denied: [],
    filesChanged: [],
    usage: {},
  };
}

type Call = {
  owner: string;
  key: string;
  result: Result;
  turn?: string;
  controller: AbortController;
  waiters: Set<() => void>;
  stopping?: Promise<void>;
};

function schedule(fire: () => void, ms: number) {
  const timer = setTimeout(fire, ms);
  return () => clearTimeout(timer);
}

export class Delegations {
  readonly #calls = new Map<string, Call>();
  readonly #open = new Map<string, Call>();
  readonly #turns = new Map<string, string>();

  constructor(
    private readonly close: (id: string) => Promise<void>,
    private readonly timer = schedule,
  ) {}

  starting(id: string) {
    const call = this.#calls.get(id);
    return (
      call?.result.state === "running" &&
      !call.turn &&
      !call.controller.signal.aborted
    );
  }

  cancelled(id: string) {
    return this.#calls.get(id)?.controller.signal.aborted;
  }

  busy(owner: string) {
    return this.#open.has(owner);
  }

  /**
   * Reserve the caller before launch so retries join the same child.
   * @remarks Adapted from T3 Code's orchestrator delegate_task and McpSessionRegistry (MIT).
   */
  delegate(
    owner: string,
    request: string | number,
    task: string,
    model: string | undefined,
    start: (child: DelegatedChat) => Promise<unknown>,
  ) {
    const turnId = this.#turns.get(owner) ?? JSON.stringify(request);
    const key = hash("sha256", JSON.stringify([turnId, task, model]));
    for (const call of this.#calls.values())
      if (call.owner === owner && call.key === key) return this.#wait(call);
    if (this.busy(owner))
      return Promise.resolve(
        "This chat already has an open call. Wait for it or cancel it first.",
      );
    const id = randomUUID();
    const controller = new AbortController();
    const call: Call = {
      owner,
      key,
      result: empty(id, "running"),
      controller,
      waiters: new Set(),
    };
    this.#calls.set(id, call);
    this.#open.set(owner, call);
    const pending = this.#wait(call);
    void start({
      id,
      parent: { chatId: owner, turnId },
      task: maskHistorySecrets(task),
      model,
      signal: controller.signal,
    }).catch((error: unknown) => {
      this.fail(
        id,
        error instanceof HttpError
          ? error.code
          : "Cannot start the Codex chat.",
      );
    });
    return pending;
  }

  async read(
    owner: string,
    name: "wait" | "call_status" | "cancel_call",
    id: string,
  ) {
    const call = this.#calls.get(id);
    if (!call || call.owner !== owner) return empty(id, "unknown");
    if (name === "cancel_call") await this.#cancel(call);
    if (name === "wait") return this.#wait(call);
    return this.#snapshot(call);
  }

  #snapshot({ result }: Call) {
    return {
      ...result,
      text: maskHistorySecrets(result.text),
      denied: [...result.denied],
      filesChanged: [...result.filesChanged],
      usage: { ...result.usage },
    };
  }

  #wait(call: Call) {
    if (call.result.state !== "running")
      return Promise.resolve(this.#snapshot(call));
    return new Promise<Result>((resolve) => {
      let clear: (() => void) | undefined;
      const wake = () => {
        call.waiters.delete(wake);
        clear?.();
        resolve(this.#snapshot(call));
      };
      call.waiters.add(wake);
      clear = this.timer(wake, 45_000);
    });
  }

  #finish(call: Call, state: State, text?: string) {
    if (call.result.state !== "running") return;
    call.result.state = state;
    if (text !== undefined) call.result.text = text;
    this.#open.delete(call.owner);
    for (const wake of call.waiters) wake();
  }

  #cancel(call: Call) {
    if (call.result.state !== "running") return call.stopping;
    if (!call.stopping) {
      call.controller.abort();
      call.stopping = this.close(call.result.callId).then(
        () => {
          this.#finish(call, "cancelled");
        },
        (error: unknown) => {
          call.stopping = undefined;
          throw error;
        },
      );
    }
    return call.stopping;
  }

  stop(id: string) {
    this.#turns.delete(id);
    const child = this.#calls.get(id);
    if (child?.result.state === "running" && !child.controller.signal.aborted) {
      child.controller.abort();
      this.#finish(child, "cancelled");
    }
    const call = this.#open.get(id);
    return call && this.#cancel(call);
  }

  clear() {
    for (const call of this.#open.values()) {
      call.controller.abort();
      this.#finish(call, "cancelled");
    }
    this.#calls.clear();
    this.#turns.clear();
  }

  fail(id: string, reason: string) {
    const call = this.#calls.get(id);
    if (call && !call.controller.signal.aborted)
      this.#finish(call, "failed", reason);
  }

  denied(id: string, request: string) {
    const result = this.#calls.get(id)?.result;
    const masked = maskHistorySecrets(request);
    if (result?.state === "running" && !result.denied.includes(masked))
      result.denied.push(masked);
  }

  event(id: string, event: TurnEvent) {
    if (event.type === "turn.started") this.#turns.set(id, event.turnId);
    const call = this.#calls.get(id);
    if (
      !call ||
      call.result.state !== "running" ||
      call.controller.signal.aborted
    )
      return;
    if (event.type === "turn.started" && event.source === "chat")
      call.turn ??= event.turnId;
    if (
      !call.turn ||
      (event.turnId !== undefined && call.turn !== event.turnId)
    )
      return;
    const result = call.result;
    if (event.type === "chat" && "text" in event) result.text += event.text;
    if (event.type === "usage") result.usage = { ...event.usage };
    if (event.type === "turn.ended") {
      result.filesChanged = event.filesChanged?.map(maskHistorySecrets) ?? [];
      this.#finish(
        call,
        event.status,
        event.failure
          ? event.failure.message || event.failure.code
          : event.lastAnswer,
      );
    }
  }
}
