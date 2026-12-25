import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeFile, unlink } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { isTestProcess } from "../../../shared/test-process.js";
import { run, readTreeCommands } from "../exec/index.js";

const HOME_DATA_DIR = path.join(os.homedir(), ".dispatch");

const DATA_DIR = ((): string => {
  const override = process.env.DISPATCH_DIR;
  const testing = isTestProcess();
  if (override && override.trim() !== "") {
    const dir = path.resolve(override);
    if (!testing || dir !== path.join(os.userInfo().homedir, ".dispatch"))
      return dir;
  }
  if (testing) {
    return path.join(os.tmpdir(), `dispatch-unisolated-${process.pid}`);
  }
  return HOME_DATA_DIR;
})();

export const TMUX_SERVER_ARGS: readonly string[] =
  DATA_DIR === HOME_DATA_DIR
    ? []
    : [
        "-L",
        `dsp-${createHash("sha256").update(DATA_DIR).digest("hex").slice(0, 12)}`,
      ];

export const CODEX_VIEW_PREFIX = "dsp-codex-view-";

function refuseViewInput(target: string) {
  if (target.replace(/^=/, "").startsWith(CODEX_VIEW_PREFIX))
    throw new Error("Dispatch cannot send keys to a Codex view.");
}

export async function sweepCodexViews(live: ReadonlySet<string>) {
  for (const name of live)
    if (name.startsWith(CODEX_VIEW_PREFIX)) await killSession("=" + name);
}

const END_OF_OPTIONS = "-".repeat(2);

/**
 * Run tmux against this instance's server.
 *
 * @remarks Empty for the home instance (`~/.dispatch`), so its existing sessions on the default server survive an upgrade. Every other data directory gets a private server, so a test instance can never capture, attach to, or kill the real instance's sessions. `NODE_ENV` is dropped so a server that this call starts does not give the service's `production` to card shells.
 */
function tmux(
  args: string[],
  opts?: Parameters<typeof run>[2],
): ReturnType<typeof run> {
  return run("tmux", [...TMUX_SERVER_ARGS, ...args], {
    ...opts,
    env: { ...opts?.env, NODE_ENV: undefined },
  });
}

const HYPERLINKS_FEATURE_ENTRIES = [
  "xterm-256color:hyperlinks",
  "tmux-256color:hyperlinks",
] as const;

const NO_SERVER_STDERR = /no server running|error connecting/;

/** A user's own superset entry contains Dispatch's entry as a substring and would make a substring guard skip a grant that was never actually made. */
async function serverOptionEntries(name: string): Promise<Set<string>> {
  try {
    const { stdout } = await tmux(["show", "-g", "-v", name]);
    return new Set(
      stdout
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    );
  } catch {
    return new Set();
  }
}

/**
 * Idempotently grant the tmux SERVER (a global, not per-session, option) the
 * {@link HYPERLINKS_FEATURE_ENTRIES} terminal-feature. Checked-then-appended rather than
 * unconditionally appended, because `set -ag` on an array option duplicates the entry on every
 * call and the tmux server outlives many backend boots (tmux is the app's own source of truth
 * for session survival across restarts) — an unconditional per-boot append would grow the option
 * unboundedly over the server's lifetime. Never throws: a missing tmux server makes the read
 * fail, which is treated as "not yet configured"; an append failure carrying a
 * {@link NO_SERVER_STDERR} signature is silently skipped (expected, self-healing state); and any
 * other append failure only warns — this is a best-effort capability grant, not a boot-blocking
 * requirement — the same degrade-never-crash contract every other optional capability grant in
 * this codebase follows.
 * @remarks Called at boot (`bootstrap/index.ts`) AND after every successful `newSession`.
 * `terminal-features` is server-global, not session-scoped, but scope does not decide the call
 * site: tmux never auto-starts a server for `show`/`set`, so the boot-time call fails whenever
 * no server exists yet (the normal post-reboot state), and tmux's default `exit-empty on` kills
 * a sessionless server — server options do not persist — so a mid-run server restart loses the
 * grant too. Immediately after `new-session` succeeds is the only moment a live server is
 * guaranteed, and the idempotency check keeps the repeated calls duplicate-free (a
 * parallel-kickoff race can at worst append one benign duplicate entry). RESEARCH's live OSC-8
 * probe found the escape sequences server-side (via a direct `capture-pane -e`) but a
 * live-streamed fresh-attach client received ZERO of them until this feature was granted;
 * smoke-verified only, per 59-02-SUMMARY.md.
 * @see docs/ARCHITECTURE.md#terminal-ttyd
 */
export async function ensureHyperlinksTerminalFeature(): Promise<void> {
  const current = await serverOptionEntries("terminal-features");
  const missing = HYPERLINKS_FEATURE_ENTRIES.filter(
    (entry) => !current.has(entry),
  );
  if (missing.length === 0) return;
  try {
    for (const entry of missing) {
      await tmux(["set", "-ag", "terminal-features", entry]);
    }
  } catch (err) {
    const failure = err as Error & { stderr?: string };
    if (NO_SERVER_STDERR.test(failure.stderr ?? "")) return;
    console.warn(
      `[tmux] could not grant xterm-256color the hyperlinks terminal-feature, Cmd+Click on real Claude Code OSC-8 links may not work: ${failure.message}`,
    );
  }
}

const NO_ALT_SCREEN_OVERRIDE_ENTRY = "tmux-256color:smcup@:rmcup@";

/** Idempotently append {@link NO_ALT_SCREEN_OVERRIDE_ENTRY} to the server's terminal-overrides. See docs/adr/terminal-scrollback.md. */
export async function ensureNoAltScreenOverride(): Promise<void> {
  const current = await serverOptionEntries("terminal-overrides");
  if (current.has(NO_ALT_SCREEN_OVERRIDE_ENTRY)) return;
  try {
    await tmux([
      "set",
      "-ag",
      "terminal-overrides",
      NO_ALT_SCREEN_OVERRIDE_ENTRY,
    ]);
  } catch (err) {
    const failure = err as Error & { stderr?: string };
    if (NO_SERVER_STDERR.test(failure.stderr ?? "")) return;
    console.warn(
      `[tmux] could not cancel smcup/rmcup for tmux-256color clients: mobile terminal scrollback stays pinned to the visible screen: ${failure.message}`,
    );
  }
}

const PTY_SHIM_PATH = path.join(DATA_DIR, "pty-shim.py");

/** Stripping the markers restores linefeed scrolling. See docs/adr/pty-output.md. */
export function wrapWithPtyShim(commandArgv: string[]): string[] {
  if (commandArgv.length === 0 || !existsSync(PTY_SHIM_PATH))
    return commandArgv;
  return [PTY_SHIM_PATH, ...commandArgv];
}

/**
 * Pin tmux `mouse off` at session scope for `name`, idempotently.
 *
 * @remarks The session-scope pin overrides a later server-global `set -g mouse on` from anyone
 * on the shared server, which would otherwise make tmux capture the mouse and turn a
 * web-terminal drag into a copy-mode selection that never reaches the clipboard.
 */
export async function pinMouseOff(name: string): Promise<void> {
  await tmux(["set", "-t", name, "mouse", "off"]);
}

/**
 * Pin tmux `status off` at session scope for `name`.
 *
 * @remarks Dispatch cancels the alternate screen so the web client keeps local scrollback, but
 * that leaves tmux drawing its status bar on the primary screen's bottom row. A scroll then
 * carries that row up into xterm's scrollback, freezing a green `[session] window` bar in the
 * middle of long output. The bar is turned off at session scope, which leaves the shared
 * server's other clients' status bars untouched.
 */
export async function pinStatusOff(name: string): Promise<void> {
  await tmux(["set", "-t", name, "status", "off"]);
}

/** Reset `pane-border-status` to off. See docs/adr/terminal-scrollback.md. */
export async function pinPaneBorderOff(name: string): Promise<void> {
  const window = `=${name}:`;
  const onePane = "#{==:#{window_panes},1}";
  const off = `set -w -t ${window} pane-border-status off`;
  await tmux([
    "set-hook",
    "-t",
    window,
    "window-layout-changed",
    `if -F -t ${window} '${onePane}' '${off}'`,
    ";",
    "if",
    "-F",
    "-t",
    window,
    onePane,
    off,
  ]);
}

const WINDOW_COLUMNS = "200";
const WINDOW_ROWS = "50";
const MIN_WINDOW_WIDTH = 120;

/**
 * The tmux command list that resizes `target` to 200x50 and gives the size back to the clients.
 *
 * @remarks `resize-window` also sets `window-size manual` on the window, so the second command
 * sets `latest` again. Otherwise the next client to attach would see a clipped 200x50 view.
 */
function restoreWindowCommands(target: string): string[] {
  return [
    "resize-window",
    "-t",
    target,
    "-x",
    WINDOW_COLUMNS,
    "-y",
    WINDOW_ROWS,
    ";",
    "set-option",
    "-w",
    "-t",
    target,
    "window-size",
    "latest",
  ];
}

/**
 * Size session `name`'s window to its latest client, and back to 200x50 when the last client detaches.
 *
 * @remarks The ttyd client must show exactly the pane, so the window follows the client, and a
 * phone may shrink it while attached. The `client-detached` hook restores 200x50 when no client
 * is left, because `latest` keeps the last client's size and the pane parsers need at least 120
 * columns.
 */
export async function pinWindowSizeToClient(name: string): Promise<void> {
  const window = `=${name}:`;
  const restore = restoreWindowCommands(window).join(" ");
  await tmux([
    "set-option",
    "-t",
    name,
    "window-size",
    "latest",
    ";",
    "set-hook",
    "-t",
    name,
    "client-detached",
    `if -F -t ${window} '#{==:#{session_attached},0}' { ${restore} }`,
  ]);
}

/**
 * Resize session `name`'s window to 200x50 when it is narrower than 120 columns and no client is attached.
 *
 * @remarks An attached client keeps its size, so a phone is not resized under its user. A failed
 * probe leaves the window as it is for the next caller to try.
 */
export async function widenNarrowWindow(name: string): Promise<void> {
  const target = `=${name}:`;
  try {
    const { stdout } = await tmux([
      "display",
      "-p",
      "-t",
      target,
      "#{window_width} #{session_attached}",
    ]);
    const [width, attached] = stdout
      .trim()
      .split(" ")
      .map((part) => Number.parseInt(part, 10));
    if (Number.isNaN(width) || width >= MIN_WINDOW_WIDTH || attached !== 0) {
      return;
    }
    await tmux(restoreWindowCommands(target));
    console.warn(
      `[tmux] widened ${name} from ${width} to ${WINDOW_COLUMNS} columns`,
    );
  } catch (err) {
    console.warn(`[tmux] could not widen ${name}: ${(err as Error).message}`);
  }
}

/**
 * True if tmux session `name` exists (`has-session -t <name>` exits 0).
 *
 * @remarks Any error reads as `false`, because a dead tmux server means "no session" (NEW-10). With
 * `strict`, only a missing session or server reads as `false` and any other error is thrown.
 * @see docs/ARCHITECTURE.md#resilience-and-reconcile
 */
export async function hasSession(
  name: string,
  options?: { strict: boolean },
): Promise<boolean> {
  try {
    await tmux(["has-session", "-t", name]);
    return true;
  } catch (err) {
    if (!options?.strict) return false;
    const { code, stderr } = err as { code?: number; stderr?: string };
    const message = stderr?.trim() ?? "";
    const missing = /^(?:can't find session|no such session): (.+)$/.exec(
      message,
    );
    if (
      code === 1 &&
      ((missing &&
        (missing[1] === name || missing[1] === name.replace(/^=/, ""))) ||
        message === "no such session" ||
        /^no server running(?: on .+)?$/.test(message) ||
        /^error connecting to .+ \(No such file or directory\)$/.test(message))
    ) {
      return false;
    }
    throw err;
  }
}

/**
 * The live tmux session names as a Set (`list-sessions -F '#{session_name}'`). Mirrors
 * hasSession's tolerant try/catch-to-default: BOTH no-server conditions — `no server running
 * on <sock>` (server dead, the reboot analog) and `error connecting to <sock> (No such file
 * or directory)` (socket absent) — exit non-zero, so run() throws and we return an EMPTY Set.
 * That empty-on-any-error behaviour IS the entire boot-reconcile tolerance requirement
 * (RESEARCH Probe 1). list-sessions takes NO target, so no `=` prefix.
 * @remarks Tolerant swallow-to-default (NEW-10): empty Set on any no-server/no-socket error.
 * @see docs/ARCHITECTURE.md#resilience-and-reconcile
 */
export async function listSessions(): Promise<Set<string>> {
  try {
    const { stdout } = await tmux(["list-sessions", "-F", "#{session_name}"]);
    return new Set(
      stdout
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    );
  } catch {
    return new Set();
  }
}

/**
 * Every live pane's PID, grouped by owning session.
 *
 * @remarks A session can hold more than one pane so each session name maps to an array. Returns
 * `null`, NOT an empty Map, on any throw ("unknown this tick, leave every card's derived state
 * untouched"). An empty Map would mean "no session owns any pane", which would incorrectly pause
 * every live card.
 */
export async function panePidsBySession(): Promise<Map<
  string,
  number[]
> | null> {
  try {
    const { stdout } = await tmux(
      ["list-panes", "-a", "-F", "#{session_name} #{pane_pid}"],
      { timeout: 5000 },
    );
    const bySession = new Map<string, number[]>();
    for (const line of stdout.split("\n")) {
      const m = line.match(/^(\S+)\s+(\d+)$/);
      if (!m) continue;
      const list = bySession.get(m[1]) ?? [];
      list.push(Number(m[2]));
      bySession.set(m[1], list);
    }
    return bySession;
  } catch {
    return null;
  }
}

const CLAUDE_PANE_ENV = {
  CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: "1",
  CLAUDE_CODE_DISABLE_MOUSE: "1",
} as const;

const HISTORY_LIMIT = "10000";

/**
 * Create a detached session running `commandArgv` in `cwd`:
 *   `tmux set -g history-limit <n> ';' new-session -d -s <name> -c <cwd> -x 200 -y 50
 *   [-e KEY=VALUE ...] <...commandArgv>`
 * The leading `set` is a tmux command sequence, not a second process, and it MUST precede
 * `new-session` in the same invocation (see {@link HISTORY_LIMIT}).
 * The explicit -x/-y geometry is required for sane capture-pane output BEFORE any client
 * attaches (probe-verified — without it the pane has a tiny default size and readiness
 * detection is unreliable). Trailing args become the window command; an EMPTY `commandArgv`
 * makes tmux run its `default-shell` as a login shell, unwrapped, which is how ticket sessions
 * are created (`SHELL-01`). Optional `env` entries
 * become `-e KEY=VALUE` pairs (tmux ≥3.2, probe-verified on 3.6a) placed after the geometry
 * and before the command, so per-session values reach the spawned process without ever
 * appearing in its argv. The session then gets `mouse off` pinned at session scope: a later
 * `set -g mouse on` from anyone else on the shared server would otherwise make tmux capture the
 * mouse for this pane, turning every drag in the web terminal into a tmux copy-mode selection
 * (the yellow `mode-style` highlight) whose text only reaches a tmux buffer, never the clipboard.
 * Ends by re-running the idempotent hyperlinks grant: session creation is
 * the one moment a live tmux server is guaranteed, which closes the cold-boot and
 * server-restart gaps the boot-time call alone cannot cover (see
 * {@link ensureHyperlinksTerminalFeature}).
 * @remarks NEW-01: the `-x 200 -y 50` geometry is load-bearing for readiness/marker parsing.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export async function newSession(
  name: string,
  cwd: string,
  commandArgv: string[],
  env?: Record<string, string>,
): Promise<void> {
  const view = name.startsWith(CODEX_VIEW_PREFIX);
  const envArgs = Object.entries(
    view ? (env ?? {}) : { ...CLAUDE_PANE_ENV, ...env },
  ).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
  await tmux([
    "set",
    "-g",
    "history-limit",
    HISTORY_LIMIT,
    ";",
    "new-session",
    "-d",
    "-s",
    name,
    "-c",
    cwd,
    "-x",
    WINDOW_COLUMNS,
    "-y",
    WINDOW_ROWS,
    ...envArgs,
    ...(view
      ? ["env", "-u", "DISPATCH_HOOK_TOKEN", ...commandArgv]
      : wrapWithPtyShim(commandArgv)),
  ]);
  await pinMouseOff(name);
  await pinStatusOff(name);
  await pinPaneBorderOff(name);
  await pinWindowSizeToClient(name);
  await ensureHyperlinksTerminalFeature();
  await ensureNoAltScreenOverride();
}

/**
 * Capture the visible pane contents (`capture-pane -p -t <name>`) and return stdout.
 * The readiness poll (Plan 03) scans this for `? for shortcuts` / the trust dialog.
 * `join: true` adds `-J` (available on tmux 3.6a): lines tmux itself soft-wrapped are
 * rejoined, so the marker watcher parses/diffs layout-independent text after a client
 * attach resizes the pane. (The TUI's own hard-wrapped lines are unaffected — Probe 2.)
 * @remarks NEW-02: `-J` (join, tmux 3.6a) rejoins tmux's own soft-wrapped lines so the watcher
 * parses/diffs layout-independent text.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export async function capturePane(
  name: string,
  opts: { join?: boolean } = {},
): Promise<string> {
  const args = ["capture-pane", "-p"];
  if (opts.join) args.push("-J");
  args.push("-t", name);
  const { stdout } = await tmux(args);
  return stdout;
}

const SCROLLBACK_MAX_BUFFER = 32 * 1024 * 1024;

/** Capture the pane's HISTORY. See docs/adr/terminal-scrollback.md. */
export async function captureHistory(
  name: string,
  limit: number,
): Promise<string> {
  const { stdout } = await tmux(
    ["capture-pane", "-p", "-e", "-t", name, "-S", `-${limit}`, "-E", "-1"],
    { timeout: 5000, maxBuffer: SCROLLBACK_MAX_BUFFER },
  );
  return stdout;
}

/**
 * Return the pane's current size in cells (`display -t <target> -p '#{pane_width} #{pane_height}'`).
 * The marker watcher stores BOTH beside the flip-back baseline: a ttyd client attach OR detach
 * resizes the window and rewraps the whole transcript, so a baseline taken at another geometry is
 * invalid. Width alone missed the detach case — a ttyd sweep-kill drops the client and shrinks the
 * pane HEIGHT (14→12) at constant width, which rewrapped/reflowed the body and false-flipped a
 * still-blocked card. Fetching both in ONE display call keeps it to a single subprocess per check.
 * @remarks NEW-03: fetch BOTH width and height — a width-only guard missed the ttyd-detach case
 * (height 14→12 at constant width → rewrap → false-flip a still-blocked card). NEW-04: an
 * unparseable (NaN) size THROWS, because a silent NaN compares unequal forever and disables
 * flip-back.
 * @see docs/ARCHITECTURE.md#watcher-discriminator
 */
export async function paneSize(
  target: string,
): Promise<{ width: number; height: number }> {
  const { stdout } = await tmux([
    "display",
    "-t",
    target,
    "-p",
    "#{pane_width} #{pane_height}",
  ]);
  const [width, height] = stdout
    .trim()
    .split(/\s+/)
    .map((n) => Number.parseInt(n, 10));
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error(`unparseable pane size: ${stdout.trim()}`);
  }
  return { width, height };
}

/**
 * Load a file into a NAMED tmux buffer (`load-buffer -b <bufferName> <filePath>`).
 * Per-session buffer names (`dsp-<identifier>`) so parallel starts can't clobber each other.
 * @remarks NEW-09: per-session NAMED buffers keep parallel kickoffs from clobbering each other.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export async function loadBuffer(
  bufferName: string,
  filePath: string,
): Promise<void> {
  await tmux(["load-buffer", "-b", bufferName, filePath]);
}

/**
 * Bracketed-paste a named buffer into a session target and auto-delete the buffer:
 *   `paste-buffer -b <bufferName> -t <target> -p -d`
 * `-p` = bracketed paste (arrives as ONE message, not per-newline); `-d` = delete buffer after.
 * @remarks NEW-05: `-p` bracketed paste delivers the buffer as ONE message (not per-newline);
 * `-d` deletes the buffer after.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export async function pasteBuffer(
  bufferName: string,
  target: string,
): Promise<void> {
  refuseViewInput(target);
  await tmux(["paste-buffer", "-b", bufferName, "-t", target, "-p", "-d"]);
}

export async function pasteText(target: string, text: string): Promise<void> {
  refuseViewInput(target);
  const name = `dispatch-${randomUUID()}`;
  const file = path.join(os.tmpdir(), name);
  try {
    await writeFile(file, text, { flag: "wx", mode: 0o600 });
    await loadBuffer(name, file);
    await pasteBuffer(name, target);
  } catch (error) {
    await tmux(["delete-buffer", "-b", name]).catch(() => undefined);
    throw error;
  } finally {
    await unlink(file).catch(() => undefined);
  }
}

/**
 * Send literal key(s) to a target (`send-keys -t <target> <...keys>`).
 * Used to submit the kickoff (a separate `Enter` after the paste settles) and to accept
 * the trust dialog fallback.
 * @remarks NEW-06: the submit `Enter` is a SEPARATE send-keys AFTER the paste settles — never
 * fold the newline into the paste or the prompt fires before the full text lands.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export async function sendKeys(target: string, keys: string[]): Promise<void> {
  refuseViewInput(target);
  await tmux(["send-keys", "-t", target, ...keys]);
}

/**
 * Type `text` into a target verbatim with `send-keys -l`, never as key names or flags.
 *
 * @remarks Without `-l` tmux would read a token that spells a key name (`Enter`, `C-c`) as that key,
 * and without the end of options separator a leading hyphen would be read as flags. tmux reads a
 * trailing semicolon as a command separator, so a backslash goes before it and tmux removes it.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export async function sendLiteral(target: string, text: string): Promise<void> {
  refuseViewInput(target);
  const typed = text.endsWith(";") ? `${text.slice(0, -1)}\\;` : text;
  await tmux(["send-keys", "-l", "-t", target, END_OF_OPTIONS, typed]);
}

export const SHELL_SESSION_ENV = "DISPATCH_SHELL_SESSION";

export async function sessionEnvHas(
  name: string,
  key: string,
): Promise<boolean> {
  return (await sessionEnvValue(name, key)) !== undefined;
}

export async function sessionEnvValue(
  name: string,
  key: string,
): Promise<string | undefined> {
  try {
    const { stdout } = await tmux(["show-environment", "-t", name, key]);
    return stdout.startsWith(`${key}=`)
      ? stdout.slice(key.length + 1).trimEnd()
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A missing key and a failed lookup both return undefined.
 *
 * @remarks Only a successful listing proves absence.
 */
export async function sessionEnvMatches(
  name: string,
  key: string,
  expected: string | undefined,
): Promise<boolean> {
  if (expected !== undefined)
    return (await sessionEnvValue(name, key)) === expected;
  try {
    const { stdout } = await tmux(["show-environment", "-t", name]);
    return !stdout.split("\n").some((line) => line.startsWith(`${key}=`));
  } catch {
    return false;
  }
}

/** Only processes started after the call inherit the change, so a running shell also needs the matching export or unset typed into it. */
export async function setSessionEnv(
  name: string,
  key: string,
  value: string | undefined,
): Promise<void> {
  await tmux(
    value === undefined
      ? ["set-environment", "-u", "-t", name, key]
      : ["set-environment", "-t", name, key, value],
  );
}

/**
 * The process group of a pane's root process and the process group that owns its terminal.
 *
 * @remarks Process names are deliberately not compared. tmux reports the exec'd image (`bash`
 * for macOS `/bin/sh`) while `ps` reports argv0 (`-sh`), whereas the foreground group is exact
 * for any program the rc or the user runs.
 */
export async function paneTerminal(
  target: string,
): Promise<{ pgid: number; tpgid: number } | null> {
  const { stdout } = await tmux([
    "display-message",
    "-p",
    "-t",
    target,
    "#{pane_pid}",
  ]);
  const pid = stdout.trim();
  if (!/^\d+$/.test(pid)) return null;
  try {
    const ps = await run("ps", ["-o", "pgid=,tpgid=", "-p", pid]);
    const m = ps.stdout.trim().match(/^(\d+)\s+(\d+)$/);
    return m ? { pgid: Number(m[1]), tpgid: Number(m[2]) } : null;
  } catch {
    return null;
  }
}

export async function paneAtPrompt(target: string): Promise<boolean> {
  const terminal = await paneTerminal(target);
  return terminal !== null && terminal.pgid === terminal.tpgid;
}

/** The shell restores cooked mode when its job stops, and a REPL needs raw mode, so a cooked tty under a non-shell job is a stuck REPL. */
export async function paneTtyCooked(target: string): Promise<boolean | null> {
  try {
    const { stdout } = await tmux([
      "display-message",
      "-p",
      "-t",
      target,
      "#{pane_tty}",
    ]);
    const tty = stdout.trim();
    if (tty === "") return null;
    const stty = await run("stty", [
      process.platform === "darwin" ? "-f" : "-F",
      tty,
      "-a",
    ]);
    if (/(^|\s)-icanon(\s|$)/.test(stty.stdout)) return false;
    return /(^|\s)icanon(\s|$)/.test(stty.stdout) ? true : null;
  } catch {
    return null;
  }
}

/**
 * Kill session `name` (`kill-session -t <name>`), reporting whether tmux accepted it. Never
 * throws: the rollback/undo path must be idempotent (killing an already-gone session is a no-op).
 * @remarks Tolerant swallow-to-default (NEW-10): idempotent no-op if the session is already gone.
 * @see docs/ARCHITECTURE.md#resilience-and-reconcile
 */
export async function killSession(name: string): Promise<boolean> {
  try {
    await tmux(["kill-session", "-t", name]);
    return true;
  } catch {
    return false;
  }
}

/** A slow or failed read returns null so the shell prompt can still allow a launch. */
export async function paneCommands(target: string) {
  try {
    const args = ["display-message", "-p", "-t", target, "#{pane_pid}"];
    const { stdout } = await tmux(args, { timeout: 2000 });
    if (!/^\d+$/.test(stdout.trim())) return null;
    return await readTreeCommands(Number(stdout));
  } catch {
    return null;
  }
}
