import type { CardContext } from "./codex-context.service.js";
import { connectSocket } from "./codex-socket.service.js";
import type {
  CodexId,
  CodexMode,
  CodexApproval,
  CodexFailure,
} from "./utils/index.js";
import type { CodexCallbacks } from "./types/index.js";
import {
  parseAccountReply,
  parseModelPage,
  parseRateLimits,
  versionFromUserAgent,
  failure,
  policy,
  readMessage,
  rpcFailure,
  versionWarning,
} from "./utils/index.js";

type ThreadResult = { model: string; thread: { id: string } };
type Pending = {
  method: string;
  threadId?: string;
  parse?: (value: unknown) => unknown;
  resolve: (result: unknown) => void;
  reject: (error: CodexFailure) => void;
};

export class CodexClient {
  #socket?: Awaited<ReturnType<typeof connectSocket>>;
  #next = 0;
  #pending = new Map<CodexId, Pending>();
  #writeRoots = new Map<string, string>();
  #open = new Set<CodexId>();
  #closed = false;
  #started = false;
  warning?: string;
  version: string | null = null;
  constructor(
    private readonly path: string,
    private readonly callbacks: CodexCallbacks & { timeoutMs?: number } = {},
    private readonly socketFactory: typeof connectSocket = connectSocket,
  ) {}

  async connect() {
    if (this.#started || this.#closed)
      throw failure("other", "state", "Use a new client.");
    this.#started = true;
    try {
      this.#socket = await this.socketFactory(
        this.path,
        (text) => this.#receive(text),
        (err) => this.#finish(err, true),
      );
      if (this.#closed) {
        this.#socket.close();
        throw failure("transport", "closed", "The client is closed.");
      }
      const init = await this.#call<{ userAgent?: string }>("initialize", {
        clientInfo: { name: "dispatch", title: "Dispatch", version: "1.0.0" },
        capabilities: { experimentalApi: true, requestAttestation: false },
      });
      this.version = versionFromUserAgent(init?.userAgent);
      this.warning = versionWarning(init?.userAgent);
      this.#write({ method: "initialized" });
    } catch (error) {
      this.close();
      throw error;
    }
  }
  #write(message: object) {
    if (!this.#socket || this.#closed)
      throw failure("transport", "closed", "The client is not connected.");
    this.#socket.send(JSON.stringify(message));
  }
  readAccount() {
    return this.#call(
      "account/read",
      { refreshToken: false },
      parseAccountReply,
    );
  }
  readRateLimits() {
    return this.#call("account/rateLimits/read", {}, parseRateLimits);
  }
  listModels(cursor?: string) {
    return this.#call("model/list", { cursor }, parseModelPage);
  }
  #call<T>(
    method: string,
    params: object,
    parse?: (value: unknown) => T,
  ): Promise<T> {
    const id = ++this.#next;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(failure("transport", "timeout", "The Codex request timed out."));
      }, this.callbacks.timeoutMs ?? 30_000);
      this.#pending.set(id, {
        method,
        threadId:
          "threadId" in params && typeof params.threadId === "string"
            ? params.threadId
            : undefined,
        parse,
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        this.#write({ method, id, params });
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(
          error instanceof Error
            ? error
            : failure("other", "send", "Cannot send request."),
        );
      }
    });
  }
  async #dispatch(callback: () => unknown) {
    try {
      await callback();
    } catch (error) {
      try {
        await Promise.resolve(this.callbacks.onCallbackError?.(error));
      } catch {
        return;
      }
    }
  }
  #receive(text: string) {
    const {
      method,
      id,
      params = {},
      result,
      error,
    } = readMessage(text, this.#pending);
    if (method !== undefined) {
      if (id !== undefined) {
        this.#open.add(id);
        void this.#dispatch(() =>
          this.callbacks.onRequest?.({ method, id, params }),
        );
      } else {
        if (method === "serverRequest/resolved") {
          const key = params.requestId;
          if (typeof key === "number" || typeof key === "string")
            this.#open.delete(key);
        }
        void this.#dispatch(() =>
          this.callbacks.onNotification?.({ method, params }),
        );
      }
    } else if (id !== undefined) {
      const call = this.#pending.get(id);
      this.#pending.delete(id);
      if (error) {
        const failure = rpcFailure(error);
        if (
          call?.method === "thread/inject_items" &&
          failure.code === "method-missing"
        )
          call.resolve(false);
        else call?.reject(failure);
      } else if (call) {
        if (
          ["thread/start", "thread/resume", "turn/start"].includes(call.method)
        )
          void this.#dispatch(() =>
            this.callbacks.onReply?.(call.method, result, call.threadId),
          );
        call.resolve(result);
      }
    }
  }
  answer(id: CodexId, result: unknown) {
    if (!this.#open.has(id))
      throw failure("other", "unknown-request", "The request is not open.");
    this.#write({ id, result });
    this.#open.delete(id);
  }
  /**
   * Start each thread with read access only.
   * @remarks A start with write access makes Codex trust the folder permanently.
   */
  startThread(cwd: string, model?: string) {
    return this.#call<ThreadResult>("thread/start", {
      cwd,
      model,
      sandbox: "read-only",
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
    });
  }
  async updatePolicy(
    threadId: string,
    mode: CodexMode,
    cwd: string,
    approval?: CodexApproval,
  ) {
    this.#writeRoots.delete(threadId);
    const result = await this.#call("thread/settings/update", {
      threadId,
      ...policy(mode, cwd, approval),
    });
    if (mode === "ask") this.#writeRoots.set(threadId, cwd);
    return result;
  }
  async resumeThread(
    threadId: string,
    mode: CodexMode,
    cwd: string,
    approval?: CodexApproval,
  ) {
    this.#writeRoots.delete(threadId);
    const { approvalPolicy, approvalsReviewer } = policy(mode, cwd, approval);
    const result = await this.#call<ThreadResult>("thread/resume", {
      sandbox: "read-only",
      approvalPolicy,
      approvalsReviewer,
      threadId,
      excludeTurns: true,
    });
    await this.updatePolicy(threadId, mode, cwd, approval);
    return result;
  }
  listTurns(threadId: string, cursor?: string) {
    return this.#call<{
      data: Record<string, unknown>[];
      nextCursor: string | null;
    }>("thread/turns/list", {
      threadId,
      itemsView: "full",
      sortDirection: "asc",
      cursor,
    });
  }
  injectItems(threadId: string, context: string, items?: readonly object[]) {
    return this.#call(
      "thread/inject_items",
      {
        threadId,
        items: items ?? [
          {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: context }],
          },
        ],
      },
      () => true,
    );
  }
  async startTurn(
    threadId: string,
    text: string,
    mode: CodexMode,
    cwd: string,
    model: string | null,
    effort: string | null,
    approval?: CodexApproval,
    additionalContext?: CardContext,
  ) {
    if (mode === "ask" && this.#writeRoots.get(threadId) !== cwd)
      await this.updatePolicy(threadId, mode, cwd, approval);
    if (mode === "read") this.#writeRoots.delete(threadId);
    return this.#call<{ turn: { id: string } }>("turn/start", {
      threadId,
      input: [{ type: "text", text, text_elements: [] }],
      ...(additionalContext && { additionalContext }),
      ...(model === null ? {} : { model }),
      ...(effort === null ? {} : { effort }),
      ...policy(mode, cwd, approval),
    });
  }
  /**
   * Bind follow-up input to the turn the caller observed.
   * @remarks Adapted from T3 Code's CodexAdapter.steerTurn.
   */
  steerTurn(
    threadId: string,
    expectedTurnId: string,
    text: string,
    clientUserMessageId: string,
  ) {
    return this.#call<{ turnId: string }>("turn/steer", {
      threadId,
      expectedTurnId,
      input: [{ type: "text", text, text_elements: [] }],
      clientUserMessageId,
    });
  }
  interruptTurn(threadId: string, turnId: string) {
    return this.#call("turn/interrupt", { threadId, turnId });
  }
  #finish(error: CodexFailure, notify: boolean) {
    if (this.#closed) return;
    this.#closed = true;
    this.#writeRoots.clear();
    this.#open.clear();
    for (const call of this.#pending.values()) call.reject(error);
    this.#pending.clear();
    if (notify) void this.#dispatch(() => this.callbacks.onFailure?.(error));
  }
  close() {
    this.#finish(
      failure("transport", "closed", "The client closed the connection."),
      false,
    );
    this.#socket?.close();
  }
}
