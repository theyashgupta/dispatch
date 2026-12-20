import fs from "node:fs";
import path from "node:path";

import { AUTO_BUSY_FOOTER } from "./fake-tmux.js";
import { TOOL_MARKER, TOOL_REJECTION } from "./claude-transcripts.js";

const FAKE_CLAUDE_SCRIPT = String.raw`import fs from "node:fs";
import path from "node:path";

if (process.argv[2] === "--version") {
  process.stdout.write("2.1.999 (fake)\n");
  process.exit(0);
}

const LOGIN_URL = "https://claude.com/cai/oauth/authorize?code=abc&state=xyz";
const SECOND_IDENTITY = JSON.stringify({
  loggedIn: true,
  email: "second@example.com",
  orgId: "org-2",
  orgName: "Second Org",
  subscriptionType: "pro",
});

function leave(code, text, stream = process.stdout) {
  stream.write(text, () => process.exit(code));
}

function runAuthLogin(configDir) {
  const prompt = "Paste code here if prompted > ";
  const loginFile = path.join(configDir, ".fake-login");
  const copyIdentity = (source, fallback) => {
    if (source && fs.existsSync(source)) fs.copyFileSync(source, loginFile);
    else fs.writeFileSync(loginFile, fallback + "\n");
  };
  process.stdout.write(
    "Opening browser to sign in…\n" +
      "If the browser didn't open, visit: \x1b]8;;" + LOGIN_URL + "\x07" + LOGIN_URL + "\x1b]8;;\x07\n" +
      prompt,
  );
  let buffer = "";
  const onCode = (code) => {
    if (code === "good") {
      copyIdentity(process.env.FAKE_CLAUDE_LOGIN_IDENTITY_FILE, SECOND_IDENTITY);
      leave(0, "Logged in\n");
    } else if (code === "home") {
      copyIdentity(process.env.FAKE_CLAUDE_IDENTITY_FILE, SECOND_IDENTITY);
      leave(0, "Logged in\n");
    } else if (code === "stale") {
      leave(1, "Login failed: Request failed with status code 400\n", process.stderr);
    } else if (code === "crash") process.exit(1);
    else if (code === "hang") setTimeout(() => process.exit(1), 30000);
    else if (code === "deny") {
      leave(1, "OAuth error: error=access_denied&error_description=user+cancelled\n");
    } else if (code === "noid") leave(0, "Logged in\n");
    else {
      process.stdout.write("Invalid code. Please make sure the full code was copied.\n" + prompt);
    }
  };
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      onCode(line);
    }
  });
  process.stdin.on("end", () => process.exit(1));
}

if (process.argv[2] === "auth") {
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  const loginFile = configDir ? path.join(configDir, ".fake-login") : "";
  const homeFile = process.env.FAKE_CLAUDE_IDENTITY_FILE;
  if (process.argv[3] === "logout") {
    if (loginFile) fs.rmSync(loginFile, { force: true });
    leave(0, "Logged out\n");
  } else if (process.argv[3] === "login" && configDir) {
    runAuthLogin(configDir);
  } else {
    const source = configDir ? loginFile : homeFile;
    const logged = source && fs.existsSync(source);
    leave(0, logged ? fs.readFileSync(source, "utf8") : JSON.stringify({ loggedIn: false }) + "\n");
  }
  await new Promise(() => setInterval(() => undefined, 1 << 30));
}

if (process.argv[2] === "mcp" && process.argv[3] === "list") {
  process.stdout.write("No MCP servers configured. Use \`claude mcp add\` to add a server.\n");
  process.exit(0);
}

if (process.env.FAKE_CLAUDE_ARGV_FILE) {
  fs.appendFileSync(process.env.FAKE_CLAUDE_ARGV_FILE, JSON.stringify(process.argv.slice(2)) + "\n");
}

if (process.env.FAKE_CLAUDE_LAUNCH_LOG) {
  const launch = { pid: process.pid, argv: process.argv.slice(2), configDir: process.env.CLAUDE_CONFIG_DIR ?? null };
  fs.appendFileSync(process.env.FAKE_CLAUDE_LAUNCH_LOG, JSON.stringify(launch) + "\n");
}

process.stdout._handle?.setBlocking?.(false);

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    if (signal === "SIGINT" && dialog?.owner) return;
    try {
      if (scenario.freezeFile) fs.unlinkSync(scenario.freezeFile);
    } catch {}
    process.exit(0);
  });
}

const startedAt = Date.now();
let scenario = {};
let stamp = "";
let input = "";
let pending = null;
let idleEscape = false;
let rewind = false;
let deleted = false;
let shown = [];
let dialog = null;
let lastWarm = null;
let droppedEnters = 0;
let ownerAnswered = null;
let droppedClears = 0;
let transcriptFile = null;
let clearedAt = 0;
let statusOverride = null;
let replayStage = 0;
let wasCleared = false;
let replayChain = Promise.resolve();
let replayStopped = false;
let replayStep = 0;
const saved = {};
const waiters = [];

function scenarioPath() {
  const dir = process.env.FAKE_CLAUDE_SCENARIO_DIR;
  if (dir) {
    const card = process.env.DISPATCH_CARD_ID;
    const own = card && path.basename(card) === card ? path.join(dir, card + ".json") : "";
    if (own && fs.existsSync(own)) return own;
    const fallback = path.join(dir, "default.json");
    if (fs.existsSync(fallback)) return fallback;
  }
  return process.env.FAKE_CLAUDE_SCENARIO;
}

function loadScenario(file) {
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    text = "";
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    scenario = parsed;
  } else {
    const trimmed = text.replace(/\n+$/, "");
    scenario = { statusRows: trimmed === "" ? [] : trimmed.split("\n") };
  }
  const own = scenario.byConfigDir?.[path.basename(process.env.CLAUDE_CONFIG_DIR ?? "")];
  if (own && typeof own === "object") scenario = { ...scenario, ...own };
  const resumeAt = process.argv.indexOf("--resume");
  if (scenario.resumeMissing && resumeAt !== -1) {
    fs.writeSync(1, "No conversation found with session ID: " + process.argv[resumeAt + 1] + "\n");
    process.exit(1);
  }
  const d = scenario.dialog;
  dialog = d
    ? { title: d.title, rows: d.rows, cursor: d.cursor ?? 0, jumpTo: d.jumpTo }
    : null;
  if (own?.ownerDialog && resumeAt !== -1 && !ownerAnswered) {
    dialog = {
      title: "This session belongs to another account\n  Started as    first@example.com\n  Logged in as  second@example.com (Org)",
      rows: [
        "Exit Claude Code",
        "Change login",
        "Copy to second@example.com (Org) and continue",
        "Continue, and don't ask again for first@example.com → second@example.com (Org)",
        ...(scenario.ownerDialog.extraRow ? [scenario.ownerDialog.extraRow] : []),
      ],
      cursor: scenario.ownerDialog.cursor ?? 0,
      exitRows: [0, 1],
      owner: true,
    };
  }
}

function isWarming() {
  return Date.now() - startedAt < (scenario.warmingUpMs ?? 0);
}

function render() {
  if (scenario.loginScreen) {
    process.stdout.write("\x1b[2J\x1b[H Select login method:\n\n ❯ 1. Claude account with subscription\n   2. Anthropic Console account\n");
    return;
  }
  if (dialog?.owner) {
    const rows = dialog.rows.map((row, i) => (i === dialog.cursor ? "  ❯ " : "    ") + row);
    const footer = dialog.previous ? "  enter to confirm · esc to cancel" : "  enter to confirm · esc to exit";
    process.stdout.write("\x1b[2J\x1b[H" + ["─".repeat(40), "  " + dialog.title, ...rows, footer].join("\n"));
    return;
  }
  const status = [...(statusOverride ?? scenario.statusRows ?? [])];
  if (pending) status.push(${JSON.stringify(AUTO_BUSY_FOOTER)});
  if (deleted) status.push("  ctrl+y to paste deleted text");
  if (isWarming()) status[0] = "warming up";
  const lines = [...(scenario.transcript ?? []), ...shown];
  const menu = scenario.menuBelowBox ? status : lines;
  if (dialog) {
    menu.push(dialog.title);
    dialog.rows.forEach((row, i) => {
      menu.push((i === dialog.cursor ? "❯ " : "  ") + row);
    });
  } else {
    lines.push("");
  }
  if (rewind) {
    lines.push("  Rewind", "  Restore the code and/or conversation to the point before…", "  ❯ (current)", "  ↑/↓ to navigate · enter to continue · esc to cancel");
    process.stdout.write("\x1b[2J\x1b[H" + lines.join("\n"));
    return;
  }
  if (scenario.realBox) {
    lines.push("─".repeat(60), "❯ " + input, "─".repeat(60));
    if (input.startsWith("/") && !dialog) {
      lines.push("  ❯ /exit                    Exit the CLI", "    /context                 Show what fills the context");
    }
    lines.push("", ...status);
    process.stdout.write("\x1b[2J\x1b[H" + lines.join("\n"));
    return;
  }
  if (scenario.interrupt) lines.push("─".repeat(40));
  lines.push((scenario.prompt ?? "❯ ") + input);
  if (scenario.interrupt) lines.push("─".repeat(40));
  if (scenario.slashMenu && input.startsWith("/") && !dialog) {
    lines.push(
      "─".repeat(40),
      "  ❯ /clear      Start a new session with empty context",
      "    /compact    Clear conversation history but keep a summary",
    );
  }
  lines.push("", ...status);
  process.stdout.write("\x1b[2J\x1b[H" + lines.join("\n"));
}

function logKey(key) {
  if (!scenario.keyLogPath) return;
  const row = dialog ? dialog.rows[dialog.cursor] ?? "" : "";
  const entry = { key, row, at: new Date().toISOString() };
  fs.appendFileSync(scenario.keyLogPath, JSON.stringify(entry) + "\n");
}

function logStatus(rows) {
  if (!scenario.statusLogPath) return;
  const entry = { rows, at: new Date().toISOString() };
  fs.appendFileSync(scenario.statusLogPath, JSON.stringify(entry) + "\n");
}

function clearConversation() {
  shown = [];
  input = "";
  if (scenario.transcriptDir) {
    transcriptFile =
      scenario.transcriptDir + "/" + Date.now().toString(36) + "-fresh.jsonl";
    clearedAt = 1;
    const at = new Date().toISOString();
    const entry = (content) =>
      JSON.stringify({
        type: "user",
        message: { role: "user", content },
        timestamp: at,
      }) + "\n";
    fs.appendFileSync(
      transcriptFile,
      entry(
        "<local-command-caveat>Caveat: The command below was run directly in Claude Code.</local-command-caveat>",
      ) +
        entry(
          "<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>",
        ),
    );
  }
}

function writeEngineSessionId() {
  const file = transcriptFile ?? scenario.transcriptPath;
  if (!scenario.engineFile || !file) return;
  const id = file.split("/").pop().replace(/\.jsonl$/, "");
  const text = fs.readFileSync(scenario.engineFile, "utf8");
  fs.writeFileSync(
    scenario.engineFile,
    text.replace(/^session_id:.*$/m, "session_id: " + id),
  );
}

function submit() {
  const text = input;
  if (text === "") return;
  notifyWaiters(text);
  if (text === "/clear" && droppedClears < (scenario.dropClears ?? 0)) {
    droppedClears++;
    input = "";
    return;
  }
  if (text === "/clear") {
    wasCleared = true;
    return clearConversation();
  }
  if (text === "/exit") {
    input = "";
    if (scenario.exitMenu) {
      dialog = { title: "Background work is running", rows: ["Stay", "Exit anyway"], cursor: 0 };
      return;
    }
    shown.push("> /exit", "  ⎿  Goodbye!");
    setTimeout(() => leave(0, "\n"), scenario.exitDelayMs ?? 0);
    return;
  }
  if (scenario.interrupt === "before-output" || scenario.interrupt === "tool") {
    pending = text;
    input = "";
    if (scenario.interrupt === "tool") {
      shown.push("❯ " + text, "⏺ Bash(sleep 20)");
      appendTurn("user", text);
      appendTurn("assistant", [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "sleep 20" } }]);
    }
    return;
  }
  const limit = scenario.limitStop;
  const reply = limit ?? scenario.reply ?? "ok";
  const file = transcriptFile ?? scenario.transcriptPath;
  if (file) {
    const user = {
      type: "user",
      message: { role: "user", content: text },
      timestamp: new Date().toISOString(),
    };
    const assistant = {
      type: "assistant",
      message: {
        role: "assistant",
        ...(limit ? { model: "<synthetic>" } : {}),
        content: [{ type: "text", text: reply }],
      },
      timestamp: new Date().toISOString(),
    };
    fs.appendFileSync(
      file,
      JSON.stringify(user) + "\n" + JSON.stringify(assistant) + "\n",
    );
  }
  if (limit) {
    shown.push(
      "> " + text,
      "⏺ Working on the next step.",
      "  ⎿  " + limit,
      "/upgrade or /usage-credits to finish what you’re working on.",
      "✻ Worked for 9m 41s · done 9:07 AM",
    );
    postToHookPort(
      "/api/hook/claude",
      { hook_event_name: "StopFailure", error: "rate_limit" },
      204,
      "stop failure",
    ).catch(() => undefined);
  } else shown.push("> " + text, "● " + reply);
  input = "";
  if (clearedAt === 1) {
    clearedAt = 2;
    writeEngineSessionId();
  }
  triggerReplay();
}

function triggerReplay() {
  const replay = scenario.loop;
  if (!replay || typeof replay !== "object") return;
  if (replayStage === 0) {
    replayStage = 1;
    queueSteps("onStart", replay.onStart);
  } else if (replayStage === 1 && wasCleared) {
    replayStage = 2;
    queueSteps("afterClear", replay.afterClear);
  }
}

function queueSteps(phase, steps) {
  if (!Array.isArray(steps) || steps.length === 0) return;
  replayChain = replayChain.then(() => runSteps(phase, steps));
}

function replayLog(entry) {
  if (!scenario.replayLogPath) return;
  const row = { ...entry, at: new Date().toISOString() };
  fs.appendFileSync(scenario.replayLogPath, JSON.stringify(row) + "\n");
}

function lookup(ref) {
  const [name, ...path] = ref.split(".");
  if (name === "env") return process.env["REPLAY_" + path.join(".")];
  let value = saved[name];
  for (const seg of path) {
    if (value === null || typeof value !== "object") return undefined;
    value = value[seg];
  }
  return value;
}

const REF = /\$([A-Za-z_]\w*(?:\.\w+)+)/g;

function expand(value) {
  if (typeof value === "string") {
    const whole = value.match(/^\$([A-Za-z_]\w*(?:\.\w+)+)$/);
    const need = (ref) => {
      const found = lookup(ref);
      if (found === undefined) throw new Error("unresolved reference $" + ref);
      return found;
    };
    if (whole) return need(whole[1]);
    return value.replace(REF, (_, ref) => String(need(ref)));
  }
  if (Array.isArray(value)) return value.map(expand);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, expand(v)]),
    );
  }
  return value;
}

function notifyWaiters(text) {
  for (const waiter of waiters.splice(0)) {
    if (waiter.re.test(text)) waiter.resolve();
    else waiters.push(waiter);
  }
}

function waitForKeys(step) {
  const re = new RegExp(step.waitKeys);
  const timeoutMs = step.timeoutMs ?? 60000;
  return new Promise((resolve, reject) => {
    const waiter = {
      re,
      resolve: () => {
        clearTimeout(timer);
        resolve();
      },
    };
    const timer = setTimeout(() => {
      const at = waiters.indexOf(waiter);
      if (at !== -1) waiters.splice(at, 1);
      reject(new Error("waitKeys timed out after " + timeoutMs + " ms"));
    }, timeoutMs);
    waiters.push(waiter);
  });
}

function writeFileStep(step, append) {
  const rel = append ? step.appendFile : step.writeFile;
  if (typeof rel !== "string" || rel === "") {
    throw new Error("path must be a non-empty string");
  }
  const cwd = process.cwd();
  const resolved = path.resolve(cwd, rel);
  if (path.isAbsolute(rel) || path.relative(cwd, resolved).startsWith("..")) {
    throw new Error("path leaves the working folder: " + rel);
  }
  const content = String(expand(step.content ?? ""));
  const realCwd = fs.realpathSync(cwd);
  let walked = cwd;
  for (const part of path.relative(cwd, resolved).split(path.sep)) {
    walked = path.join(walked, part);
    let stat;
    try {
      stat = fs.lstatSync(walked);
    } catch {
      break;
    }
    if (!stat.isSymbolicLink()) continue;
    let real;
    try {
      real = fs.realpathSync(walked);
    } catch {
      throw new Error("path leaves the working folder: " + rel);
    }
    if (path.relative(realCwd, real).startsWith("..")) {
      throw new Error("path leaves the working folder: " + rel);
    }
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  if (append) fs.appendFileSync(resolved, content);
  else fs.writeFileSync(resolved, content);
  return { path: rel, bytes: Buffer.byteLength(content) };
}

async function postToHookPort(route, body, expected, label) {
  const port = process.env.DISPATCH_HOOK_PORT;
  const token = process.env.DISPATCH_HOOK_TOKEN;
  if (!port || !token) {
    throw new Error("DISPATCH_HOOK_PORT and DISPATCH_HOOK_TOKEN are required");
  }
  const res = await fetch("http://127.0.0.1:" + port + route, {
    method: "POST",
    headers: { "content-type": "application/json", "x-dispatch-token": token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (res.status !== expected) throw new Error(label + " answered " + res.status);
  return { status: res.status };
}

const ACTIONS = {
  writeFile: (step) => writeFileStep(step, false),
  appendFile: (step) => writeFileStep(step, true),
  hook: (step) => postToHookPort("/api/hook/claude", step.hook, 204, "hook"),
  waitKeys: waitForKeys,
};

async function actionStep(type, step) {
  const entry = { step: ++replayStep, type };
  try {
    const detail = await ACTIONS[type](step);
    replayLog({ ...entry, ok: true, ...detail });
    shown.push("⏺ " + type + " ok");
    return true;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    replayLog({ ...entry, ok: false, reason: reason.slice(0, 300) });
    shown.push("⏺ " + type + " FAILED " + reason);
    return false;
  }
}

async function runSteps(phase, steps) {
  if (replayStopped) return;
  for (const step of steps) {
    if (typeof step.print === "string") {
      shown.push(step.print);
      render();
    } else if (Array.isArray(step.statusRows)) {
      statusOverride = step.statusRows;
      logStatus(step.statusRows);
      render();
    } else if (typeof step.sleepMs === "number") {
      await new Promise((r) => setTimeout(r, step.sleepMs));
    } else {
      const type = Object.keys(ACTIONS).find((name) => name in step);
      if (!type) continue;
      const ok = await actionStep(type, step);
      render();
      if (!ok) return halt(phase);
    }
  }
  replayLog({ done: true, phase });
}

function halt(phase) {
  replayStopped = true;
  replayLog({ done: true, phase, stopped: true });
}

function appendTurn(role, content) {
  const file = transcriptFile ?? scenario.transcriptPath;
  if (file) fs.appendFileSync(file, JSON.stringify({
    type: role, uuid: crypto.randomUUID(), message: { role, content },
    timestamp: new Date().toISOString(),
  }) + "\n");
}

function escape() {
  if (pending) {
    if (scenario.interrupt === "tool") {
      appendTurn("user", [{ type: "tool_result", tool_use_id: "t1", content: ${JSON.stringify(TOOL_REJECTION)} }]);
      appendTurn("user", [{ type: "text", text: ${JSON.stringify(TOOL_MARKER)} }]);
      shown.push("  ⎿  Interrupted · What should Claude do instead?");
    } else input = pending;
    pending = null;
  } else if (rewind) rewind = false;
  else if (input === "") {
    rewind = idleEscape;
    idleEscape = !rewind;
  }
}

function handleKey(key) {
  if (key === "ctrl-c" && !dialog?.owner) process.exit(0);
  if ((scenario.loginScreen || scenario.escapeExits) && key === "esc") process.exit(0);
  if (scenario.logAllKeys && !dialog) logKey(key);
  if (isWarming()) return;
  if (key !== "esc") idleEscape = false;
  deleted = false;
  if (dialog) {
    if (key === "up") dialog.cursor = Math.max(0, dialog.cursor - 1);
    if (key === "down") {
      dialog.cursor = Math.min(dialog.rows.length - 1, dialog.cursor + 1);
    }
    if ((key === "up" || key === "down") && dialog.jumpTo !== undefined) {
      dialog.cursor = dialog.jumpTo;
    }
    logKey(key);
    if (dialog.owner && key === "esc") {
      if (dialog.previous) {
        dialog = dialog.previous;
        dialog.cursor = 0;
        return;
      }
      const resume = "\nResume this session with:\nclaude --resume " + process.argv[process.argv.indexOf("--resume") + 1] + "\n";
      setTimeout(() => leave(0, resume), scenario.exitDelayMs ?? 0);
      return;
    }
    if (dialog.owner && key === "enter" && dialog.cursor === 2 && !scenario.ownerDialog.directCopy) {
      dialog = {
        owner: true,
        previous: dialog,
        title: "Copy this session to second@example.com (Org)?\n\n  Continuing this conversation in a new account shares its history, including the files that Claude read, with that account. Its organization's admins may be able to read it.",
        rows: ["Continue", "Go Back"],
        cursor: 1,
      };
      return;
    }
    if (dialog.previous && key === "enter" && dialog.cursor === 1) {
      dialog = dialog.previous;
      dialog.cursor = 0;
      return;
    }
    if (dialog.exitRows && (key === "esc" || (key === "enter" && dialog.exitRows.includes(dialog.cursor)))) {
      process.exit(0);
    }
    if (dialog.owner && key === "enter") ownerAnswered = dialog.rows[dialog.cursor];
    if (key === "enter" || key === "esc") dialog = null;
    return;
  }
  if (key === "esc") return escape();
  if (key === "enter") {
    if (scenario.freezeFile && fs.existsSync(scenario.freezeFile)) return;
    if (droppedEnters < (scenario.dropEnters ?? 0)) droppedEnters++;
    else submit();
  } else if (key === "ctrl:21") {
    deleted = Boolean(input && scenario.interrupt);
    input = "";
  } else if (key === "backspace") input = input.slice(0, -1);
  else if (key.startsWith("char:")) input += key.slice(5);
}

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";
let pasting = false;
let carry = "";

function keysOf(data) {
  const arrows = { A: "up", B: "down", C: "right", D: "left" };
  const keys = [];
  let chunk = carry + data;
  carry = "";
  const marker = pasting ? PASTE_END : PASTE_START;
  for (let n = marker.length - 1; n >= (pasting ? 1 : 3); n--) {
    if (chunk.endsWith(marker.slice(0, n))) {
      carry = chunk.slice(-n);
      chunk = chunk.slice(0, -n);
      break;
    }
  }
  for (let i = 0; i < chunk.length; i++) {
    const c = chunk[i];
    if (chunk.startsWith(pasting ? PASTE_END : PASTE_START, i)) {
      pasting = !pasting;
      i += PASTE_START.length - 1;
    } else if (pasting) keys.push("char:" + (c === "\r" ? "\n" : c));
    else if (c === "\x1b") {
      const arrow = chunk[i + 1] === "[" ? arrows[chunk[i + 2]] : undefined;
      if (arrow) {
        keys.push(arrow);
        i += 2;
      } else {
        keys.push("esc");
      }
    } else if (c === "\r" || c === "\n")
      keys.push(c === "\n" && scenario.lfInserts ? "char:\n" : "enter");
    else if (c === "\x7f" || c === "\b") keys.push("backspace");
    else if (c === "\x03") keys.push("ctrl-c");
    else if (c === "\t") keys.push("tab");
    else if (c < " ") keys.push("ctrl:" + c.charCodeAt(0));
    else keys.push("char:" + c);
  }
  return keys;
}

function tick() {
  let next = "";
  const file = scenarioPath();
  try {
    const st = fs.statSync(file);
    next = file + ":" + st.mtimeMs + ":" + st.size;
  } catch {
    next = "";
  }
  const warm = isWarming();
  if (next !== stamp) {
    stamp = next;
    loadScenario(file);
    lastWarm = isWarming();
    render();
  } else if (warm !== lastWarm) {
    lastWarm = warm;
    render();
  }
}

if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdout.write("\x1b[?2004h");
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  for (const key of keysOf(chunk)) handleKey(key);
  render();
});
process.stdout.on("resize", render);
process.stdin.resume();
tick();
setInterval(tick, 300);
`;

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * Write a fake interactive `claude` that reads its scenario from `FAKE_CLAUDE_SCENARIO_DIR` or `FAKE_CLAUDE_SCENARIO`.
 *
 * @remarks Lookup order is `<dir>/<DISPATCH_CARD_ID>.json`, `<dir>/default.json`, then the variable. Scenario keys: `byConfigDir`
 * merges a partial scenario by `CLAUDE_CONFIG_DIR` folder name, `limitStop` answers each prompt as a usage limit stop, and
 * `exitOnExit` ends the process on `/exit`, `exitDelayMs` delays that end, `exitMenu` answers `/exit` with the background work menu,
 * `realBox` draws the box between rule lines with the slash menu indented under it, `resumeMissing` refuses every `--resume`, `ownerDialog` answers `--resume` with the dialog for a session of another account (`cursor` and `extraRow` change it), `loginScreen` shows the login method screen, and `freezeFile` holds every Enter while that file exists (a signal that ends the fake deletes it). The fake is test-only and sets stdout non-blocking, since a blocking write stalls on a full pty.
 */
export function writeFakeClaudeTui(binDir: string): string {
  const script = path.join(binDir, "fake-claude-tui.mjs");
  fs.writeFileSync(script, FAKE_CLAUDE_SCRIPT);
  const launcher = path.join(binDir, "claude");
  fs.writeFileSync(
    launcher,
    `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(script)} "$@"\n`,
    { mode: 0o755 },
  );
  return launcher;
}
