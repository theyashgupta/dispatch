import type { SteerResult } from "../../../../shared/chat-queue.js";
import type { ActivityItem } from "../../../../shared/session-activity.js";
import type { CodexCallbacks } from "./codex.js";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import type {
  isRecapOverlay,
  stripVolatile,
  agentOutputView,
  firstCharClass,
  diffFingerprint,
} from "../../../adapters/markers/pane-view.js";
import type {
  statusModel,
  parseStatusLine,
  capturePane,
  sendKeys,
  sendLiteral,
  pasteText,
} from "../../../shared/tmux/index.js";
import type { CommandItem } from "../../../../shared/chat-commands.js";
import type { SessionModelOption } from "../../../../shared/session-model.js";
import type {
  InterruptResult,
  StreamAnswer,
  StreamRequest,
} from "../../../../shared/stream-session.js";
import type {
  CodexFailure,
  promptIsInputRow,
  paneReady,
  inputBoxText,
  unsentBoxText,
  paneDialog,
  paneTrustDialog,
  backgroundExitMenu,
  permissionDialog,
  limitSurfaceOf,
  paneBusy,
  initialMemory,
  detectState,
  captureForInput,
  typedLine,
  pastedText,
  ClaudeStreamProcess,
  PendingRequest,
  StreamFrame,
  StreamExit,
  MapperState,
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
  readonly pane: {
    readonly promptIsInputRow: typeof promptIsInputRow;
    readonly paneReady: typeof paneReady;
    readonly inputBoxText: typeof inputBoxText;
    readonly unsentBoxText: typeof unsentBoxText;
    readonly paneDialog: typeof paneDialog;
    readonly paneTrustDialog: typeof paneTrustDialog;
    readonly backgroundExitMenu: typeof backgroundExitMenu;
    readonly permissionDialog: typeof permissionDialog;
    readonly limitSurfaceOf: typeof limitSurfaceOf;
    readonly paneBusy: typeof paneBusy;
    readonly initialMemory: typeof initialMemory;
    readonly detectState: typeof detectState;
    readonly statusModel: typeof statusModel;
    readonly parseStatusLine: typeof parseStatusLine;
    readonly isRecapOverlay: typeof isRecapOverlay;
    readonly stripVolatile: typeof stripVolatile;
    readonly agentOutputView: typeof agentOutputView;
    readonly firstCharClass: typeof firstCharClass;
    readonly diffFingerprint: typeof diffFingerprint;
    readonly captureForInput: typeof captureForInput;
    readonly typedLine: typeof typedLine;
    readonly pastedText: typeof pastedText;
    readonly capturePane: typeof capturePane;
    readonly sendKeys: typeof sendKeys;
    readonly sendLiteral: typeof sendLiteral;
    readonly pasteText: typeof pasteText;
  };
  readonly history: Omit<ProviderHistory, "usage">;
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

  detect(prefixes?: readonly string[]): Promise<string>;
  account(
    configDir?: string,
    prefixes?: readonly string[],
  ): Promise<Required<ProviderAccount>>;
  models(): SessionModelOption[];
}

export interface UsageWindow {
  usedPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}
export interface ProviderUsage {
  session?: UsageWindow;
  weekly?: UsageWindow;
  ordinaryUsageAllowed: boolean | null;
  rateLimitReachedType: string | null;
  atLimit: boolean | null;
}
export type Detected = {
  state: "ready" | "not-installed" | "too-old" | "not-logged-in" | "error";
  failure?: Pick<CodexFailure, "kind" | "code" | "message" | "retry">;
  orphanGroup?: number;
  version: string | null;
  tested: boolean;
};
type AccountPort = {
  identity(configDir?: string): Promise<ProviderAccount>;
  usage(): Promise<ProviderUsage | null | undefined>;
  loginHelp: string;
};
type SessionEvent = StreamFrame;
type HistoryCursor = { offset: number; state: MapperState };
type HistoryPage = { events: ChatEvent[]; cursor: HistoryCursor | null };

export interface TurnOptions {
  model: string | null;
  effort: string | null;
  permissionPolicy: readonly string[];
}

/** Retry is "at" for limits, "no" for the spend cap and "now" for other result errors and transport failures. */
export interface ProviderFailure {
  kind:
    | "limit"
    | "auth"
    | "context"
    | "busy"
    | "policy"
    | "transport"
    | "sandbox"
    | "other";
  code: string;
  message: string;
  retry: "now" | "at" | "no";
  /** An absent retryAt means the retry time is unknown. */
  retryAt?: string;
  limit?: { window: string; resetsAt: string };
  denied?: StreamRequest[];
  raw?: unknown;
}

type Json = Record<string, unknown>;

type TurnLifecycle =
  | { type: "turn.started"; source: "chat" | "terminal" | "call" | "auto" }
  | ({
      type: "turn.ended";
      lastAnswer?: string;
      code?: string;
      undelivered?: true;
      settlesEffort?: boolean;
      costTotalUsd?: number;
      contextMax?: number;
    } & (
      | { status: "completed" | "cancelled"; failure?: never }
      | { status: "failed"; failure: ProviderFailure }
    ));

export type TurnDetails =
  | { type: "activity"; turnId: string; items: ActivityItem[] }
  | (TurnLifecycle & { turnId: string })
  | {
      type: "session";
      turnId?: string;
      nativeId?: string;
      model?: string | null;
      models?: SessionModelOption[];
      refusedRequest?: string;
    }
  | {
      type: "request.opened";
      turnId?: string;
      requestId: string;
      toolName: string;
      input: Json;
      suggestions: unknown[];
      description: string;
      toolUseId: string;
    }
  | { type: "request.resolved"; turnId?: string; requestId: string }
  | { type: "chat"; turnId?: string; id: string }
  | { type: "chat"; turnId?: string; text: string; index: number }
  | {
      type: "usage";
      turnId?: string;
      from: "start" | "delta" | "message";
      messageId: string;
      model: string | null;
      child?: boolean;
      usage: Record<string, number>;
    };

export type TurnEvent = TurnDetails & {
  seq: number;
  at: string;
  sessionId: string;
};

export interface OpenInput {
  mcp?: { url: string; http_headers: { Authorization: string } };
  cardRepos?: readonly string[];
  sessionId: string;
  onEvent?(event: TurnEvent): void;
  cwd: string;
  nativeId?: string;
  turn(): TurnOptions;
  claude?: {
    argv: string[];
    env: Record<string, string>;
    terminal?: {
      path: string;
      args: string[];
      settingsPath: string;
      hooks: TuiLaunchInput["hooks"];
      configDir?: string;
    };
  };
  lookup(id: string): PendingRequest | undefined;
  onOpen?(session: ProviderSession): void;
  onLine?(line: string, frame: SessionEvent | null): void;
  onExit?(exit: StreamExit): void;
  onModel?(model: string, error: string | null): void;
  onEffort?(message: string, effort: string): void;
  onEffortResult?(effort: string, error: string | null): void;
  onAnswered?(id: string): void;
}

export interface ProviderSession {
  paginated?: boolean;
  revert?(beforeTurnId: string): Promise<void>;
  readonly canSteer?: boolean;
  steer?(id: string, text: string, finish: (result: SteerResult) => void): void;
  readonly nativeId: string;
  readonly events: AsyncIterable<SessionEvent>;
  send(input: UserContent, turn: TurnOptions): Promise<{ turnId: string }>;
  configure(options: TurnOptions): Promise<TurnOptions>;
  answer(requestId: string, answer: StreamAnswer): Promise<void>;
  cancel(): Promise<InterruptResult>;
  history(cursor?: HistoryCursor): Promise<HistoryPage>;
  terminal(): TuiLaunch | null;
  close(): Promise<void>;
}

interface CodexRecord {
  open(
    threadId: string,
    emit?: (event: TurnDetails) => void,
    card?: boolean,
  ): CodexCallbacks & {
    cancel(): void;
    close(): void;
    fill(client: {
      listTurns(
        threadId: string,
        cursor?: string,
      ): Promise<{
        data: Record<string, unknown>[];
        nextCursor: string | null;
      }>;
    }): Promise<void>;
  };
  delete(threadId: string): void;
}

export interface Provider {
  readonly record?: CodexRecord;
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  detect(): Promise<Detected>;
  account: AccountPort;
  stop?(sessionId: string): Promise<void>;
  models(account?: ProviderAccount): Promise<SessionModelOption[]>;
  commands(cwd: string, runtime?: Runtime): Promise<CommandItem[]>;
  open(input: OpenInput): Promise<ProviderSession>;
}
