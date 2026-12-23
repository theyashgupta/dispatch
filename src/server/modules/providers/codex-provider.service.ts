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
const CACHE_MS = 60000;
const key = "provider-status";
interface Snapshot {
  status: Detected;
  identity?: ProviderAccount;
  usage?: ProviderUsage;
  models?: SessionModelOption[];
}
interface Options {
  root?: string;
  command?: readonly [string, ...string[]];
  timeoutMs?: number;
}

async function read(client: CodexClient): Promise<Snapshot> {
  await client.connect();
  const version = client.version;
  const tested = client.warning === undefined;
  const status = { version, tested };
  if (version) {
    const [major, minor] = version.split(".").map(Number);
    if (major === 0 && (minor < 178 || version.startsWith("0.178.0-")))
      return { status: { ...status, state: "too-old" } };
  }
  const result = await client.readAccount();
  if (!result)
    throw failure("other", "account", "Invalid Codex account reply.");
  const identity = {
    loggedIn: result.signedIn,
    email: result.account?.maskedEmail ?? "",
    subscriptionType: result.account?.plan ?? "",
  };
  if (!result.signedIn)
    return { status: { ...status, state: "not-logged-in" }, identity };
  const usage = await client.readRateLimits();
  if (!usage) throw failure("other", "usage", "Invalid Codex usage reply.");
  const models: SessionModelOption[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_MODEL_PAGES; i++) {
    const page = await client.listModels(cursor);
    if (!page) throw failure("other", "models", "Invalid Codex model reply.");
    for (const { id, label, efforts } of page.models)
      models.push({ value: id, label, efforts });
    if (page.nextCursor === null) break;
    cursor = page.nextCursor;
  }
  return { status: { ...status, state: "ready" }, identity, usage, models };
}

async function probe(
  server: CodexServer,
  timeoutMs: number,
): Promise<Snapshot> {
  const deadline = Date.now() + timeoutMs;
  let client: CodexClient | undefined;
  let timer: NodeJS.Timeout | undefined;
  let orphanGroup: number | undefined;
  try {
    let snapshot: Snapshot;
    try {
      const started = await server.start(key);
      orphanGroup = started.orphanGroup;
      client = new CodexClient(started.socketPath, {
        onCallbackError: () => console.warn("Codex callback failed."),
      });
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(failure("transport", "timeout", "Codex read timed out.")),
          Math.max(0, deadline - Date.now()),
        );
      });
      snapshot = await Promise.race([read(client), timeout]);
    } finally {
      clearTimeout(timer);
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
        : err.code === "ENOENT"
          ? failure("other", "not-installed", "Codex is not installed.")
          : failure("transport", "server", "Cannot run the Codex server.");
    const { kind, code, message, retry } = reason;
    const state =
      code === "not-installed"
        ? "not-installed"
        : code === "method-missing"
          ? "too-old"
          : kind === "auth"
            ? "not-logged-in"
            : "error";
    return {
      status: {
        state,
        version: client?.version ?? null,
        tested: !!client && !client.warning && !!client.version,
        failure: { kind, code, message, retry },
        ...(orphanGroup !== undefined && { orphanGroup }),
      },
    };
  } finally {
    if (orphanGroup !== undefined)
      console.warn("Codex orphanGroup", orphanGroup);
  }
}
export function createCodexProvider({
  root,
  command,
  timeoutMs = 15000,
}: Options = {}): Provider {
  const server = new CodexServer(root, command, timeoutMs);
  let pending: Promise<Snapshot> | undefined;
  let cached: Snapshot | undefined;
  let expires = 0;
  function load() {
    if (cached && Date.now() < expires) return Promise.resolve(cached);
    pending ??= probe(server, timeoutMs)
      .then((result) => {
        cached = result;
        expires = Date.now() + CACHE_MS;
        return result;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }
  return {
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
        return (await load()).usage ?? null;
      },
    },
    async models() {
      return (await load()).models ?? [];
    },
    commands: () => Promise.resolve([]),
    open: () =>
      Promise.reject(
        failure(
          "other",
          "not-available",
          "A Codex session is not available yet.",
        ),
      ),
  };
}
