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
import type { ProviderAdapter } from "./types/index.js";
import {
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

export const DEFAULT_PROVIDER_ID = "claude";

const claude: ProviderAdapter = {
  id: DEFAULT_PROVIDER_ID,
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

const providers = new Map([[claude.id, claude]]);

/** Reject unknown ids so a session cannot silently switch providers. */
export function getProvider(id: string): ProviderAdapter {
  const provider = providers.get(id);
  if (!provider) throw new Error(`Unknown provider: ${id}`);
  return provider;
}
