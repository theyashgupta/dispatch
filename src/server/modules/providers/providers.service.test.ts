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
import assert from "node:assert/strict";
import test from "node:test";
import { settingsModelOptions } from "../../../shared/session-model.js";
import {
  claudeBinaryPath,
  readClaudeIdentity,
} from "../../shared/claude/index.js";
import { isolateEnv } from "../../test-support/fixtures.js";
import {
  UnknownProviderError,
  getProvider,
  lookupProvider,
} from "./providers.service.js";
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

void test("Claude uses one adapter with exclusive runtime access", () => {
  const adapter = getProvider("claude");
  assert.equal(getProvider("claude"), adapter);
  assert.deepEqual(adapter, {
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
  });
});

void test("Claude lists the same commands as chatCommands", async () => {
  const adapter = getProvider("claude");
  for (const runtime of adapter.runtimes) {
    assert.deepEqual(
      await adapter.commands("/dev/null", "/dev/null", runtime),
      await chatCommands("/dev/null", "/dev/null", runtime),
    );
  }
});

void test("an unknown provider error includes the requested id", () => {
  assert.throws(
    () => getProvider("missing"),
    new UnknownProviderError("missing"),
  );
});

void test("detect resolves the same executable as claudeBinaryPath", async (t) => {
  const env = isolateEnv();
  t.after(() => env.cleanup());
  process.env.PATH = env.root;
  const prefixes = [env.binDir];
  assert.equal(
    await getProvider("claude").detect(prefixes),
    env.binDir + "/claude",
  );
  assert.equal(await claudeBinaryPath(prefixes), env.binDir + "/claude");
});

void test("a missing executable leaves the bare name and an unknown login", async (t) => {
  const env = isolateEnv();
  t.after(() => env.cleanup());
  process.env.PATH = env.root;
  const adapter = getProvider("claude");
  assert.equal(await adapter.detect([]), "claude");
  assert.deepEqual(await adapter.account(env.home, []), {
    loggedIn: null,
    email: "",
    orgId: "",
    orgName: "",
    subscriptionType: "",
  });
});

void test("models preserves the settings choices and effort levels", () => {
  const efforts = ["low", "medium", "high", "xhigh", "max"];
  assert.deepEqual(getProvider("claude").models(), [
    { value: "claude-opus-5-5", label: "Opus 5.5", efforts },
    { value: "claude-sonnet-5-5", label: "Sonnet 5.5", efforts },
    { value: "claude-fable-5-2", label: "Fable 5.2", efforts },
    { value: "claude-fable-5-1", label: "Fable 5.1", efforts },
  ]);
});

void test("Claude stream arguments and resume arguments stay in order for reviews", () => {
  const provider = getProvider("claude");
  assert.deepEqual(
    [...provider.streamArgs, ...provider.resume("conv-1")],
    [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--permission-prompt-tool",
      "stdio",
      "--resume",
      "conv-1",
    ],
  );
});

test("only the generic lookup accepts Codex", () => {
  assert.equal(lookupProvider("claude").id, "claude");
  assert.equal(lookupProvider("codex").id, "codex");
  assert.throws(() => getProvider("codex"), UnknownProviderError);
  assert.throws(() => lookupProvider("missing"), UnknownProviderError);
});
