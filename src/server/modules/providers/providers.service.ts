import { codexHistory } from "./codex-record.service.js";
import type {
  ChatCommandList,
  CommandItem,
} from "../../../shared/chat-commands.js";
import {
  DEFAULT_PROVIDER_ID,
  sessionProvider,
} from "../../../shared/active-session.js";
import {
  isRecapOverlay,
  stripVolatile,
  agentOutputView,
  firstCharClass,
  diffFingerprint,
} from "../../adapters/markers/pane-view.js";
import {
  statusModel,
  parseStatusLine,
  capturePane,
  sendKeys,
  sendLiteral,
  pasteText,
} from "../../shared/tmux/index.js";
import { settingsModelOptions } from "../../../shared/session-model.js";
import {
  claudeBinaryPath,
  readClaudeIdentity,
} from "../../shared/claude/index.js";
import { createCodexProvider } from "./codex-provider.service.js";
import { createSessionProvider } from "./session.service.js";
import type {
  ProviderAdapter,
  Provider,
  ProviderHistory,
} from "./types/index.js";
import {
  readTranscriptUsage,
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
  ingestClaudeHook,
  isTranscriptPath,
  isInsideRoot,
  resolveTranscriptPath,
  readTranscriptFrom,
  readTranscriptLines,
  readTranscriptTail,
  listSubagents,
  createTranscriptMapper,
  transcriptTurnEnded,
  answerLine,
  interruptLine,
  parseStreamLine,
  setModelLine,
  userMessageLine,
  buildClaudeLaunch,
  chatCommands,
  claudeResumeArgs,
  prepareAccountDir,
  spawnClaudeStream,
  STREAM_ARGS,
  streamChildEnv,
} from "./utils/index.js";

/** Calls without a session use the default because there is no provider picker. */
export const NO_SESSION_PROVIDER_ID = DEFAULT_PROVIDER_ID;

export class UnknownProviderError extends Error {
  constructor(readonly providerId: string) {
    super(`Unknown provider: ${providerId}`);
    this.name = "UnknownProviderError";
  }
}

const claude: ProviderAdapter = {
  id: "claude",
  label: "Claude",
  icon: "claude",
  runtimes: ["stream", "tmux"],
  attach: "exclusive",
  commands: chatCommands,
  tuiCommand: buildClaudeLaunch,
  resume: claudeResumeArgs,
  streamArgs: STREAM_ARGS,
  streamEnv: streamChildEnv,
  spawnStream: spawnClaudeStream,
  prepareAccount: prepareAccountDir,
  ingestHook: ingestClaudeHook,
  pane: {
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
    statusModel,
    parseStatusLine,
    isRecapOverlay,
    stripVolatile,
    agentOutputView,
    firstCharClass,
    diffFingerprint,
    captureForInput,
    typedLine,
    pastedText,
    capturePane,
    sendKeys,
    sendLiteral,
    pasteText,
  },
  history: {
    isPath: isTranscriptPath,
    isInsideRoot,
    resolvePath: resolveTranscriptPath,
    readFrom: readTranscriptFrom,
    readLines: readTranscriptLines,
    readTail: readTranscriptTail,
    subagents: listSubagents,
    mapper: createTranscriptMapper,
    turnEnded: transcriptTurnEnded,
  },
  events: parseStreamLine,
  send: userMessageLine,
  answer: answerLine,
  setModel: setModelLine,
  interrupt: interruptLine,
  detect: claudeBinaryPath,
  account: readClaudeIdentity,
  models: settingsModelOptions,
};

const codex = createCodexProvider();
export const codexProbe = { snapshot: codex.snapshot };
export const stopCodexProbe = codex.shutdown;
const providers = new Map<
  string,
  { provider: Provider; adapter?: ProviderAdapter }
>([
  [claude.id, { provider: createSessionProvider(claude), adapter: claude }],
  [codex.id, { provider: codex }],
]);

export function composerCommands(
  session: { provider?: string } | undefined,
  commands: CommandItem[],
): ChatCommandList {
  return {
    commands,
    capabilities: {
      readsFileMentions:
        (session ? sessionProvider(session) : NO_SESSION_PROVIDER_ID) ===
        claude.id,
    },
  };
}

export function lookupProvider(id: string): Provider {
  const entry = providers.get(id);
  if (!entry) throw new UnknownProviderError(id);
  return entry.provider;
}

export function providerIds() {
  return providers.keys();
}

/** Reject unknown ids so a session cannot silently switch providers. */
export function getProvider(id: string): ProviderAdapter {
  const provider = providers.get(id)?.adapter;
  if (!provider) throw new UnknownProviderError(id);
  return provider;
}

const claudeHistory: ProviderHistory = {
  ...claude.history,
  usage: readTranscriptUsage,
};

export function getHistory(id: string): ProviderHistory {
  if (id === claude.id) return claudeHistory;
  if (id === codex.id) return codexHistory;
  throw new UnknownProviderError(id);
}
