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
} from "../../../shared/tmux/index.js";
import type { CommandItem } from "../../../../shared/chat-commands.js";
import type { SessionModelOption } from "../../../../shared/session-model.js";
import type { StreamAnswer } from "../../../../shared/stream-session.js";
import type {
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
    readonly capturePane: typeof capturePane;
    readonly sendKeys: typeof sendKeys;
    readonly sendLiteral: typeof sendLiteral;
  };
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
