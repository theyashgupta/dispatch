import fs from "node:fs";
import path from "node:path";

/** SIGKILL cannot be caught, so a child killed that way leaves no exit line. */
const FAKE_STREAM_SCRIPT = String.raw`import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const scenario = JSON.parse(fs.readFileSync(process.env.FAKE_CLAUDE_STREAM_SCENARIO, "utf8"));
const logFile = process.env.FAKE_CLAUDE_STREAM_LOG;
const log = (entry) => { if (logFile) fs.appendFileSync(logFile, JSON.stringify(entry) + "\n"); };
if (process.argv[2] === "auth") process.exit(0);
log({ argv: process.argv.slice(2), pid: process.pid, configDir: process.env.CLAUDE_CONFIG_DIR ?? null });
if (logFile) {
  const logExit = (code, signal) => log({ pid: process.pid, code, signal, time: Date.now() });
  const onExit = (code) => logExit(code, null);
  process.once("exit", onExit);
  for (const signal of ["SIGTERM", "SIGINT"]) {
    function onSignal() {
      logExit(null, signal);
      process.off("exit", onExit);
      process.off(signal, onSignal);
      process.kill(process.pid, signal);
    }
    process.on(signal, onSignal);
  }
}
if (scenario.startupError !== undefined) {
  fs.writeSync(2, scenario.startupError);
  process.exit(1);
}
const models = scenario.modelsByConfigDir?.[process.env.CLAUDE_CONFIG_DIR ?? ""] ?? scenario.models;

const resumeAt = process.argv.indexOf("--resume");
let sessionId = resumeAt >= 0 ? process.argv[resumeAt + 1] : (scenario.sessionId ?? "00000000-0000-4000-8000-000000000001");
const emit = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
const record = (entry) => {
  if (scenario.projectsDir) {
    fs.mkdirSync(scenario.projectsDir, { recursive: true });
    fs.appendFileSync(path.join(scenario.projectsDir, sessionId + ".jsonl"), JSON.stringify({ sessionId, uuid: randomUUID(), timestamp: new Date().toISOString(), ...entry }) + "\n");
  }
};
let inited = false;
let clears = 0;
let started = 0;
let running = false;
let total = scenario.startCost ?? 0;
let seq = 0;
let interrupt = null;
const open = new Map();
const openTasks = [];

function waitForInterrupt(ms) {
  return new Promise((resolve) => {
    interrupt = resolve;
    if (ms !== undefined) setTimeout(() => resolve("timeout"), ms);
  });
}

function partialMessage(step) {
  const id = step.id ?? "msg_" + ++seq;
  const model = step.model ?? "fake-model";
  const usage = step.usage ?? {};
  const start = {
    input_tokens: usage.input_tokens ?? 0,
    cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
    cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
    output_tokens: 1,
  };
  const text = step.text ?? "";
  const event = (e) => emit({ type: "stream_event", event: e, session_id: sessionId, parent_tool_use_id: null });
  event({ type: "message_start", message: { id, type: "message", role: "assistant", model, content: [], usage: start } });
  event({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
  emit({ type: "assistant", message: { id, type: "message", role: "assistant", model, content: [{ type: "text", text }], usage: start }, session_id: sessionId, parent_tool_use_id: null });
  event({ type: "content_block_stop", index: 0 });
  event({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: usage.output_tokens ?? 0 } });
  event({ type: "message_stop" });
}

function ask(step) {
  const id = "req-" + ++seq;
  emit({ type: "control_request", request_id: id, request: {
    subtype: step.subtype ?? "can_use_tool",
    tool_name: step.tool,
    input: step.input ?? {},
    ...(step.suggestions ? { permission_suggestions: step.suggestions } : {}),
    tool_use_id: "toolu_" + seq,
  } });
  return Promise.race([
    new Promise((resolve) => open.set(id, resolve)),
    waitForInterrupt().then(() => "interrupted"),
  ]).finally(() => open.delete(id));
}

async function runTurn(steps) {
  running = true;
  let ended = false;
  for (const step of steps) {
    if (step.type === "text") {
      record({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: step.text }] } });
      emit({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: step.text }] }, session_id: sessionId });
    } else if (step.type === "raw") {
      emit(step.frame);
      if (step.ms) await new Promise((r) => setTimeout(r, step.ms));
    } else if (step.type === "message") {
      partialMessage(step);
    } else if (step.type === "subagent") {
      const parent = "toolu_task_" + ++seq;
      emit({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: parent, name: "Task", input: { description: "sub" } }] }, session_id: sessionId, parent_tool_use_id: null });
      emit({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: step.text ?? "subagent work" }] }, session_id: sessionId, parent_tool_use_id: parent });
      if (step.open) {
        openTasks.push(parent);
        log({ subagent: "open", id: parent });
      } else emit({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: parent, content: "done" }] }, session_id: sessionId, parent_tool_use_id: null });
    } else if (step.type === "subagent_done") {
      for (const parent of openTasks.splice(0)) {
        log({ subagent: "done", id: parent });
        emit({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: parent, content: "done" }] }, session_id: sessionId, parent_tool_use_id: null });
      }
    } else if (step.type === "rate_limit") {
      emit({ type: "rate_limit_event", rate_limit_info: { status: step.status } });
    } else if (step.type === "crash") {
      process.exit(step.code ?? 1);
    } else if (step.type === "result") {
      total += step.cost ?? 0;
      emit({ type: "result", subtype: step.subtype ?? "success", is_error: step.error === true || (step.subtype !== undefined && step.subtype !== "success"), ...(step.text ? { result: step.text } : {}), modelUsage: step.modelUsage, total_cost_usd: total, session_id: sessionId });
      ended = true;
      break;
    } else if (step.type === "ask" && step.noWait) {
      void ask(step);
    } else {
      const answer = step.type === "wait" ? await waitForInterrupt(step.ms).then((why) => why ?? "interrupted") : await ask(step);
      if (answer === "interrupted") {
        if (step.silent) await new Promise(() => {});
        total += step.interruptCost ?? 0;
        emit({ type: "result", subtype: "error_during_execution", is_error: true, modelUsage: step.modelUsage, total_cost_usd: step.omitCost ? undefined : total, session_id: sessionId });
        ended = true;
        break;
      }
    }
  }
  if (!ended) {
    total += 0.01;
    emit({ type: "result", subtype: "success", is_error: false, total_cost_usd: total, session_id: sessionId });
  }
  running = false;
  interrupt = null;
}

function clear() {
  const old = sessionId;
  sessionId = scenario.clearIds?.[clears++] ?? randomUUID();
  emit({ type: "conversation_reset", new_conversation_id: randomUUID(), trigger: "clear", session_id: old });
  record({ type: "derived-from", v: 1, sessions: [{ type: "claude_code_session", id: old, via: "clear" }] });
  record({ type: "user", message: { role: "user", content: "<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>" } });
  record({ type: "system", subtype: "local_command", content: "<local-command-stdout></local-command-stdout>", level: "info" });
  emit({ type: "system", subtype: "init", session_id: sessionId, model: "fake-model", permissionMode: "default" });
  emit({ type: "result", subtype: "success", is_error: false, result: "", num_turns: 0, total_cost_usd: total, session_id: sessionId });
}

function onFrame(frame) {
  if (frame.type === "control_request") {
    const body = frame.request?.subtype === "initialize" && models ? { models } : {};
    if (frame.request?.subtype === "set_model" && scenario.setModelError) {
      emit({ type: "control_response", response: { subtype: "error", request_id: frame.request_id, error: scenario.setModelError } });
    } else {
      emit({ type: "control_response", response: { subtype: "success", request_id: frame.request_id, response: body } });
    }
    if (frame.request?.subtype === "interrupt" && running) {
      for (const id of open.keys()) emit({ type: "control_cancel_request", request_id: id });
      interrupt?.();
    }
  } else if (frame.type === "control_response") {
    open.get(frame.response?.request_id)?.(frame.response?.response);
  } else if (frame.type === "user" && !running) {
    if (!inited) {
      inited = true;
      emit({ type: "system", subtype: "init", session_id: sessionId, model: "fake-model", permissionMode: "default" });
    }
    const content = frame.message?.content;
    const text = typeof content === "string" ? content : (content ?? []).map((p) => p.text ?? "").join("");
    if (text.trim() === "/clear") clear();
    else {
      record({ type: "user", message: { role: "user", content } });
      void runTurn(scenario.turns?.[started++] ?? []);
    }
  }
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  log({ stdin: line });
  onFrame(JSON.parse(line));
}).on("close", () => process.exit(0));
`;

/**
 * Write a fake `claude -p` that speaks stream-json from a scripted scenario file.
 *
 * @remarks `FAKE_CLAUDE_STREAM_SCENARIO` names `{ sessionId?, startCost?, models?, modelsByConfigDir?, setModelError?, projectsDir?, clearIds?, turns: Step[][] }`, where turn n
 * runs on the n-th user message written while no turn runs and a mid-turn message is dropped. Steps are
 * `text`, `message` (partial frames in the CLI order, `usage` counts sent by `message_start` and by
 * the one `message_delta` at the end), `subagent` (a Task tool use, one frame with its
 * `parent_tool_use_id` and the tool result; `open` holds the result until a `subagent_done`
 * step), `ask` (`noWait` goes on with the request open), `wait` (until interrupt or `ms`; `interruptCost` adds to the total, `silent` sends no result),
 * `rate_limit`, `result` (`cost` adds to the total, `error` and
 * `text` set `is_error` and the result text) and `crash`. `models` is the `initialize` response list,
 * `modelsByConfigDir` replaces it for the `CLAUDE_CONFIG_DIR` it names, and
 * `setModelError` makes `set_model` answer an error with that text. `startupError` exits before the first frame. A `--resume <id>` argument keeps
 * that id. The message "/clear" runs no turn: it answers `conversation_reset`, a new `init` with the
 * next `clearIds` entry (else a random id) and a `result`, as the CLI does. With `projectsDir` each
 * user message and `text` step is appended to `<projectsDir>/<session id>.jsonl`, and a clear starts
 * the new file with the `derived-from` line, the command entry and the `local_command` entry.
 * `FAKE_CLAUDE_STREAM_LOG` gets one line per spawn with the argv and `CLAUDE_CONFIG_DIR`, every
 * stdin line, and one line when an `open` subagent starts and when it is done. An `auth` command
 * (a sign out) exits at once, so account removal never waits on a stream that never closes.
 */
export function writeFakeClaudeStream(binDir: string): string {
  const script = path.join(binDir, "fake-claude-stream.mjs");
  fs.writeFileSync(script, FAKE_STREAM_SCRIPT);
  return script;
}

/** Single-quote a value for a POSIX shell line. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** Write the fake as an executable `claude` in `binDir`, for a caller that builds a real launch argv. */
export function writeFakeClaudeStreamBin(binDir: string): string {
  const script = writeFakeClaudeStream(binDir);
  const launcher = path.join(binDir, "claude");
  fs.writeFileSync(
    launcher,
    `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(script)} "$@"\n`,
    { mode: 0o755 },
  );
  return launcher;
}

/** The launch argv that runs the fake script with the current node binary. */
export function fakeStreamArgv(script: string, extra: string[] = []): string[] {
  return [process.execPath, script, ...extra];
}
