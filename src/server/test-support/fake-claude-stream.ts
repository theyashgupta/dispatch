import fs from "node:fs";
import path from "node:path";

const FAKE_STREAM_SCRIPT = String.raw`import fs from "node:fs";
import readline from "node:readline";

const scenario = JSON.parse(fs.readFileSync(process.env.FAKE_CLAUDE_STREAM_SCENARIO, "utf8"));
const logFile = process.env.FAKE_CLAUDE_STREAM_LOG;
const log = (entry) => { if (logFile) fs.appendFileSync(logFile, JSON.stringify(entry) + "\n"); };
log({ argv: process.argv.slice(2), pid: process.pid });

const sessionId = scenario.sessionId ?? "00000000-0000-4000-8000-000000000001";
const emit = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
let started = 0;
let running = false;
let total = scenario.startCost ?? 0;
let seq = 0;
let interrupt = null;
const open = new Map();

function waitForInterrupt() {
  return new Promise((resolve) => { interrupt = resolve; });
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
      emit({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: step.text }] }, session_id: sessionId });
    } else if (step.type === "rate_limit") {
      emit({ type: "rate_limit_event", rate_limit_info: { status: step.status } });
    } else if (step.type === "crash") {
      process.exit(step.code ?? 1);
    } else if (step.type === "result") {
      total += step.cost ?? 0;
      emit({ type: "result", subtype: step.subtype ?? "success", is_error: step.error === true || (step.subtype !== undefined && step.subtype !== "success"), ...(step.text ? { result: step.text } : {}), total_cost_usd: total, session_id: sessionId });
      ended = true;
      break;
    } else {
      const answer = step.type === "wait" ? await waitForInterrupt().then(() => "interrupted") : await ask(step);
      if (answer === "interrupted") {
        emit({ type: "result", subtype: "error_during_execution", is_error: true, total_cost_usd: total, session_id: sessionId });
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

function onFrame(frame) {
  if (frame.type === "control_request") {
    const body = frame.request?.subtype === "initialize" && scenario.models ? { models: scenario.models } : {};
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
    if (started === 0) {
      emit({ type: "system", subtype: "init", session_id: sessionId, model: "fake-model", permissionMode: "default" });
    }
    void runTurn(scenario.turns?.[started++] ?? []);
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
 * @remarks `FAKE_CLAUDE_STREAM_SCENARIO` names `{ sessionId?, startCost?, models?, setModelError?, turns: Step[][] }`, where turn n
 * runs on the n-th user message written while no turn runs and a mid-turn message is dropped. Steps are
 * `text`, `ask`, `wait` (until interrupt), `rate_limit`, `result` (`cost` adds to the total, `error` and
 * `text` set `is_error` and the result text) and `crash`. `models` is the `initialize` response list, and
 * `setModelError` makes `set_model` answer an error with that text.
 * `FAKE_CLAUDE_STREAM_LOG` gets the argv and every stdin line.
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
