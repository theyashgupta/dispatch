import type { CommandItem } from "../../../../shared/chat-commands.js";
import type { SessionModelOption } from "../../../../shared/session-model.js";
import type { StreamAnswer } from "../../../../shared/stream-session.js";
import type {
  ClaudeStreamProcess,
  PendingRequest,
  StreamFrame,
  UserContent,
  TuiLaunch,
  TuiLaunchInput,
} from "../utils/index.js";
import type { ProviderAccount } from "./provider-account.js";
import type { ProviderHistory } from "./provider-history.js";
import type { ProviderHookPayload } from "./provider-hook-payload.js";

type Runtime = "stream" | "tmux";

export interface ProviderAdapter {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly runtimes: readonly Runtime[];
  readonly attach: "exclusive" | "shared";
  tuiCommand(input: TuiLaunchInput): TuiLaunch;
  resume(
    nativeId: string | undefined,
    opts?: { continueLast: boolean },
  ): string[];
  readonly streamArgs: readonly string[];
  streamEnv(launchEnv: Record<string, string>): Record<string, string>;
  spawnStream(
    argv: string[],
    opts: { cwd: string; env: Record<string, string> },
    onLine: (line: string) => void,
  ): ClaudeStreamProcess;
  readonly prepareAccount: (
    account: { configDir?: string; external?: boolean },
    cwd: string,
  ) => Promise<void>;
  ingestHook(raw: unknown): ProviderHookPayload;
  readonly history: ProviderHistory;
  readonly events: (
    line: string,
    known?: { has(id: string): boolean },
  ) => StreamFrame | null;
  readonly send: (content: UserContent) => string;
  readonly answer: (
    pending: PendingRequest,
    answer: StreamAnswer,
  ) => string | null;
  readonly setModel: (requestId: string, model: string) => string;
  readonly interrupt: (requestId: string) => string;
  commands(
    cwd: string,
    home?: string,
    runtime?: Runtime,
  ): Promise<CommandItem[]>;

  /** Resolve the executable so launch can use the installed CLI. */
  detect(): Promise<string>;
  /** Identify the login that owns a configuration directory. */
  account(configDir?: string): Promise<ProviderAccount>;
  /** Supply the choices shown by the model picker. */
  models(): SessionModelOption[];
}
