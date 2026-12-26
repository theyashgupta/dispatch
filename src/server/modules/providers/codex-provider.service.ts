import {
  openCodexSession,
  type SessionDependencies,
} from "./codex-session.service.js";
import { codexRecord } from "./codex-record.service.js";
import { resolveWithPrefixes } from "../../shared/binary/index.js";
import type { SessionModelOption } from "../../../shared/session-model.js";
import { CodexClient } from "./codex-client.service.js";
import { CodexServer } from "./codex-server.service.js";
import type {
  Detected,
  Provider,
  ProviderAccount,
  ProviderUsage,
} from "./types/index.js";
import { failure, type CodexFailure } from "./utils/index.js";

const MAX_MODEL_PAGES = 10;
const READY_CACHE_MS = 60_000;
const INCOMPLETE_CACHE_MS = 5_000;
const key = CodexServer.probeKey;
interface Snapshot {
  status: Detected;
  identity?: ProviderAccount;
  usage?: ProviderUsage;
  models?: SessionModelOption[];
}
interface Options extends SessionDependencies {
  root?: string;
  prefixes?: readonly string[];
  command?: readonly [string, ...string[]];
  timeoutMs?: number;
}

function tooOld(version: string | null) {
  if (!version) return false;
  const [major, minor] = version.split(".").map(Number);
  return major === 0 && (minor < 178 || version.startsWith("0.178.0-"));
}

async function catalog(client: CodexClient) {
  const models: SessionModelOption[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_MODEL_PAGES; i++) {
    const page = await client.listModels(cursor);
    if (!page) throw failure("other", "models", "Invalid Codex model reply.");
    for (const { id, label, efforts, defaultEffort } of page.models)
      models.push({ value: id, label, efforts, defaultEffort });
    if (page.nextCursor === null) break;
    cursor = page.nextCursor;
  }
  return models;
}

async function optional<T>(
  request: Promise<T | null>,
  cancelled: Promise<never>,
) {
  try {
    return (await Promise.race([request, cancelled])) ?? undefined;
  } catch (error) {
    if ((error as CodexFailure)?.code === "method-missing") throw error;
    return undefined;
  }
}

async function read(
  client: CodexClient,
  cancelled: Promise<never>,
): Promise<Snapshot> {
  await Promise.race([client.connect(), cancelled]);
  const version = client.version;
  const tested = client.warning === undefined;
  const status = { version, tested };
  if (tooOld(version)) return { status: { ...status, state: "too-old" } };
  const result = await Promise.race([client.readAccount(), cancelled]);
  if (!result)
    throw failure("other", "account", "Invalid Codex account reply.");
  const identity = {
    loggedIn: result.signedIn,
    email: result.account?.maskedEmail ?? "",
    subscriptionType: result.account?.plan ?? "",
  };
  if (!result.signedIn)
    return { status: { ...status, state: "not-logged-in" }, identity };
  const [usage, models] = await Promise.all([
    optional(client.readRateLimits(), cancelled),
    optional(catalog(client), cancelled),
  ]);
  return { status: { ...status, state: "ready" }, identity, usage, models };
}

async function makeServer({ root, command, prefixes, timeoutMs }: Options) {
  let launch = command;
  if (!launch) {
    const binary = await resolveWithPrefixes("codex", prefixes);
    if (!binary)
      throw failure("other", "not-installed", "Codex is not installed.");
    launch = [binary];
  }
  return new CodexServer(root, launch, timeoutMs);
}

async function probe(
  { root, command, prefixes }: Options,
  timeoutMs: number,
  shutdown: AbortSignal,
): Promise<Snapshot> {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, shutdown]);
  const timer = setTimeout(
    () =>
      controller.abort(
        failure("transport", "timeout", "Codex read timed out."),
      ),
    timeoutMs,
  );
  let earlyVersion: string | null = null;
  let client: CodexClient | undefined;
  let orphanGroup: number | undefined;
  try {
    const server = await makeServer({ root, command, prefixes, timeoutMs });
    let snapshot: Snapshot;
    try {
      const started = await server
        .start(key, signal)
        .catch(async (error: unknown) => {
          if ((error as CodexFailure)?.code === "early-exit")
            earlyVersion = await server.version(signal);
          throw error;
        });
      orphanGroup = started.orphanGroup;
      signal.throwIfAborted();
      client = new CodexClient(started.socketPath, {
        onCallbackError: () => console.warn("Codex callback failed."),
      });
      const cancelled = new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason as Error), {
          once: true,
        });
      });
      snapshot = await read(client, cancelled);
    } finally {
      client?.close();
      await server.stop(key);
    }
    if (orphanGroup !== undefined) snapshot.status.orphanGroup = orphanGroup;
    return snapshot;
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { orphanGroup?: number };
    orphanGroup ??= err.orphanGroup;
    const reason =
      error instanceof Error && "kind" in error && "retry" in error
        ? (error as CodexFailure)
        : command && err.code === "ENOENT"
          ? failure("other", "not-installed", "Codex is not installed.")
          : failure("transport", "server", "Cannot run the Codex server.");
    const { kind, code, message, retry } = reason;
    const state =
      code === "not-installed"
        ? "not-installed"
        : code === "method-missing" || tooOld(earlyVersion)
          ? "too-old"
          : kind === "auth"
            ? "not-logged-in"
            : "error";
    return {
      status: {
        state,
        version: client?.version ?? earlyVersion,
        tested: !!client && !client.warning && !!client.version,
        failure: { kind, code, message, retry },
        ...(orphanGroup !== undefined && { orphanGroup }),
      },
    };
  } finally {
    clearTimeout(timer);
    if (orphanGroup !== undefined)
      console.warn("Codex orphanGroup", orphanGroup);
  }
}
export function createCodexProvider(options: Options = {}): Provider & {
  record: typeof codexRecord;
  shutdown: () => Promise<void>;
  snapshot: (force: boolean) => Promise<Snapshot>;
} {
  const shutdown = new AbortController();
  const { timeoutMs = 15000 } = options;
  let pending: Promise<Snapshot> | undefined;
  let recheckQueued = false;
  let cached: Snapshot | undefined;
  let expires = 0;

  async function refresh(): Promise<Snapshot> {
    recheckQueued = false;
    if (shutdown.signal.aborted)
      return { status: { state: "error", version: null, tested: false } };
    const snapshot = await probe(options, timeoutMs, shutdown.signal);
    cached = snapshot;
    expires =
      Date.now() +
      (snapshot.status.state === "ready" && snapshot.usage !== undefined
        ? READY_CACHE_MS
        : INCOMPLETE_CACHE_MS);
    return snapshot;
  }

  function load(force = false) {
    if (pending && (!force || recheckQueued)) return pending;
    if (!force && cached && Date.now() < expires)
      return Promise.resolve(cached);
    recheckQueued = pending !== undefined;
    const next = pending ? pending.then(refresh) : refresh();
    const result = next.finally(() => {
      if (pending === result) pending = undefined;
    });
    pending = result;
    return result;
  }
  return {
    record: codexRecord,
    stop: (sessionId) =>
      (options.server ?? new CodexServer(options.root)).stop(sessionId),
    snapshot: load,
    async shutdown() {
      shutdown.abort(failure("transport", "shutdown", "Dispatch is stopping."));
      await pending;
    },
    id: "codex",
    label: "Codex",
    icon: "codex",
    async detect() {
      return (await load()).status;
    },
    account: {
      loginHelp: "Sign in to Codex.",
      async identity() {
        return (
          (await load()).identity ?? {
            loggedIn: false,
            email: "",
            subscriptionType: "",
          }
        );
      },
      async usage() {
        return (await load()).usage;
      },
    },
    async models() {
      return (await load()).models ?? [];
    },
    commands: () => Promise.resolve([]),
    open(input) {
      const available =
        !shutdown.signal.aborted &&
        !(cached?.status.state === "not-installed" && Date.now() < expires);
      return openCodexSession(
        input,
        options,
        () => makeServer(options),
        available,
        () => cached?.models,
      );
    },
  };
}
