import type {
  CodexAccount,
  CodexModel,
  CodexState,
  CodexStatus,
} from "../../../shared/codex-status.js";
import { resolveBinaryPath } from "../../shared/binary/index.js";
import { spawnPiped } from "../../shared/exec/index.js";
import { createTtlCache } from "../../shared/utils/index.js";
import {
  parseAccountReply,
  parseModelPage,
  splitLines,
  versionFromUserAgent,
} from "./utils/index.js";

const TIMEOUT_MS = 15_000;
const CACHE_MS = 5 * 60_000;
const MAX_MODEL_PAGES = 10;
const MAX_LINE_CHARS = 1_000_000;
const CACHE_KEY = "status";
const INITIALIZE_ID = 1;
const ACCOUNT_ID = 2;
const FIRST_MODEL_PAGE_ID = 3;

const cache = createTtlCache<CodexStatus>(CACHE_MS);
let inFlight: Promise<CodexStatus> | null = null;

interface RpcMessage {
  id?: number;
  method?: string;
  result?: unknown;
  error?: unknown;
}

/**
 * Read the Codex CLI state: installed, signed in, the account and the models.
 *
 * @remarks A result is cached for five minutes and concurrent reads share one CLI start, because
 * each read starts an app-server child. An error is not cached, so a slow cold start does not hold
 * the error for five minutes. `refresh` skips the cache for the Recheck button.
 */
export function readCodexStatus(
  opts: { refresh?: boolean; timeoutMs?: number } = {},
): Promise<CodexStatus> {
  if (opts.refresh !== true) {
    const hit = cache.get(CACHE_KEY);
    if (hit !== undefined) return Promise.resolve(hit);
  }
  inFlight ??= probeCodex(opts.timeoutMs ?? TIMEOUT_MS)
    .then((status) => {
      if (status.state !== "error") cache.set(CACHE_KEY, status);
      return status;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/**
 * Build a status record stamped with the check time.
 */
function statusOf(
  state: CodexState,
  version: string | null = null,
  account: CodexAccount | null = null,
  models: CodexModel[] = [],
): CodexStatus {
  return {
    state,
    version,
    account,
    models,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Start `codex app-server`, ask for the account and the models, then end the child.
 *
 * @remarks Only `account/read` with `refreshToken: false` and `model/list` are sent, so a check
 * never signs in, signs out or renews a credential. The CLI keeps the credential; Dispatch reads
 * the masked account only.
 */
async function probeCodex(timeoutMs: number): Promise<CodexStatus> {
  const bin = await resolveBinaryPath("codex");
  if (bin === null) return statusOf("not-installed");
  let child: ReturnType<typeof spawnPiped>;
  try {
    child = spawnPiped(bin, ["app-server"], { stopAtShutdown: true });
  } catch {
    return statusOf("error");
  }
  const proc = child;
  return new Promise((resolve) => {
    let done = false;
    let buffer = "";
    let expectedId = INITIALIZE_ID;
    let version: string | null = null;
    let account: CodexAccount | null = null;
    const models: CodexModel[] = [];

    const finish = (status: CodexStatus): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      proc.stdin?.end();
      proc.kill();
      resolve(status);
    };
    const send = (message: object): void => {
      proc.stdin?.write(`${JSON.stringify(message)}\n`);
    };
    const request = (id: number, method: string, params: object): void => {
      expectedId = id;
      send({ id, method, params });
    };
    const handle = (message: RpcMessage): void => {
      if (message.method !== undefined || message.id !== expectedId) return;
      if (message.error !== undefined)
        return finish(statusOf("error", version));
      if (message.id === INITIALIZE_ID) {
        const result = message.result as { userAgent?: unknown } | undefined;
        version = versionFromUserAgent(result?.userAgent);
        send({ method: "initialized" });
        request(ACCOUNT_ID, "account/read", { refreshToken: false });
        return;
      }
      if (message.id === ACCOUNT_ID) {
        const reply = parseAccountReply(message.result);
        if (reply === null) return finish(statusOf("error", version));
        if (!reply.signedIn) return finish(statusOf("not-signed-in", version));
        account = reply.account;
        request(FIRST_MODEL_PAGE_ID, "model/list", {});
        return;
      }
      const page = parseModelPage(message.result);
      if (page === null) return finish(statusOf("error", version, account));
      models.push(...page.models);
      const pageCount = message.id - FIRST_MODEL_PAGE_ID + 1;
      if (page.nextCursor !== null && pageCount < MAX_MODEL_PAGES) {
        request(message.id + 1, "model/list", { cursor: page.nextCursor });
        return;
      }
      finish(statusOf("ready", version, account, models));
    };

    const timer = setTimeout(
      () => finish(statusOf("error", version)),
      timeoutMs,
    );
    proc.on("error", () => finish(statusOf("error")));
    proc.on("exit", () => finish(statusOf("error", version)));
    proc.stdin?.on("error", () => undefined);
    proc.stderr?.resume();
    proc.stdout?.setEncoding("utf8");
    proc.stdout?.on("data", (chunk: string) => {
      const { lines, rest } = splitLines(buffer + chunk);
      if (rest.length > MAX_LINE_CHARS)
        return finish(statusOf("error", version));
      buffer = rest;
      for (const line of lines) {
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof message === "object" && message !== null) {
          handle(message as RpcMessage);
        }
      }
    });
    request(INITIALIZE_ID, "initialize", {
      clientInfo: { name: "dispatch", version: "1" },
    });
  });
}
