import { run } from "../../shared/exec/index.js";
import { DEFAULT_PROVIDER_ID, getProvider } from "../providers/index.js";
import type { AskRequest } from "../../../shared/types.js";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import { boardSnapshot, listCards, wireItems } from "./data/index.js";
import { buildAskContext, buildAskPrompt } from "./utils/index.js";
import { managedClaudeEnv } from "../../services/orchestration/claude-accounts.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";

const ASK_TIMEOUT_MS = 180_000;
const stopAll = new AbortController();
const running = new Set<Promise<unknown>>();

/** Keep the service alive until the active answer is delivered. */
export function askBusy() {
  return running.size > 0;
}

type AskFailure = "timeout" | "empty" | "exit";

/**
 * A failed Ask run, named by kind so the route maps it to a status without reading its output.
 */
export class AskError extends Error {
  constructor(readonly kind: AskFailure) {
    super(`ask ${kind}`);
  }
}

/**
 * Run headless `claude -p` with no tools over a prompt on stdin and return its trimmed answer.
 *
 * @remarks run() sets `killed` only for its own timeout kill, which is how a timeout is told
 * apart from an abort or a crash. Hooks are disabled because user hooks and plugins would otherwise receive
 * the whole board prompt. `timeoutMs` exists for the timeout test only.
 */
export async function askClaude(
  prompt: string,
  signal: AbortSignal,
  timeoutMs = ASK_TIMEOUT_MS,
): Promise<string> {
  const pending = runAsk(prompt, signal, timeoutMs);
  running.add(pending);
  try {
    return await pending;
  } finally {
    running.delete(pending);
  }
}

async function runAsk(
  prompt: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<string> {
  const claudePath = await getProvider(DEFAULT_PROVIDER_ID).detect();
  if (stopAll.signal.aborted) throw new AskError("exit");
  const runSignal = AbortSignal.any([signal, stopAll.signal]);
  let stdout: string;
  try {
    const pending = run(
      claudePath,
      [
        "-p",
        "--output-format",
        "text",
        "--tools",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--settings",
        '{"disableAllHooks":true}',
      ],
      {
        cwd: DISPATCH_DIR,
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        killEscalationMs: 5_000,
        stopAtShutdown: true,
        env: managedClaudeEnv(),
        signal: runSignal,
        input: prompt,
      },
    );
    ({ stdout } = await pending);
  } catch (err) {
    const timedOut = (err as { killed?: boolean }).killed === true;
    throw new AskError(timedOut ? "timeout" : "exit");
  }
  const answer = stdout.trim();
  if (answer === "") throw new AskError("empty");
  return answer;
}

/**
 * Abort every running Ask child and resolve once each has exited, for server shutdown.
 *
 * @remarks An aborted run settles only after its child exits, which can take the 5 s kill
 * escalation for a child that ignores SIGTERM.
 */
export async function stopAskRuns(): Promise<void> {
  stopAll.abort();
  await Promise.allSettled(running);
}

/**
 * Answer one Ask request from the full board: every card, every item and the sync meta.
 *
 * @remarks Async so a throw while building the context rejects, which the route's finally needs
 * to clear its single-flight flag.
 */
export async function answerAsk(
  request: AskRequest,
  signal: AbortSignal,
): Promise<string> {
  const { syncedAt, enabledSources } = boardSnapshot(DEFAULT_BOARD_KEY);
  const context = buildAskContext(
    listCards(DEFAULT_BOARD_KEY),
    wireItems(),
    { syncedAt, enabledSources: enabledSources ?? [] },
    new Date(),
  );
  return askClaude(
    buildAskPrompt(context, request.history, request.question),
    signal,
  );
}
