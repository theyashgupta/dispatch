import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerCleanup } from "./process-cleanup.js";

export interface IsolatedEnv {
  root: string;
  home: string;
  dispatchDir: string;
  binDir: string;
  keychainDir: string;
  cleanup: () => void;
}

const FAKE_CLAUDE = `#!/bin/sh
HOME_IDENTITY='{"loggedIn":true,"email":"home@example.com","orgId":"org-home","orgName":"Home Org","subscriptionType":"max"}'
case "$1 $2" in
  "-p /usage")
    [ -n "$FAKE_KEYCHAIN_DIR" ] || exit 1
    printf '%s\\n' "\${CLAUDE_CONFIG_DIR-unset}" "$PWD" "$@" >> "$FAKE_KEYCHAIN_DIR/renewals"
    file="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.credentials.json"
    case "$(cat "$FAKE_KEYCHAIN_DIR/renew-mode" 2>/dev/null)" in
      success) echo '{"claudeAiOauth":{"accessToken":"new","expiresAt":4102444800000}}' > "$file" ;;
      invalid_grant) rm -f "$file"; exit 1 ;;
      *) exit 1 ;;
    esac
    ;;
  "auth status")
    if [ -z "$CLAUDE_CONFIG_DIR" ] && [ -f "$FAKE_CLAUDE_IDENTITY_FILE" ]; then
      cat "$FAKE_CLAUDE_IDENTITY_FILE"
      if grep -Eq '"loggedIn"[[:space:]]*:[[:space:]]*false' "$FAKE_CLAUDE_IDENTITY_FILE"; then exit 1; fi
    elif [ -z "$CLAUDE_CONFIG_DIR" ]; then
      echo "$HOME_IDENTITY"
    elif [ -f "$CLAUDE_CONFIG_DIR/.fake-login" ]; then
      cat "$CLAUDE_CONFIG_DIR/.fake-login"
      if grep -Eq '"loggedIn"[[:space:]]*:[[:space:]]*false' "$CLAUDE_CONFIG_DIR/.fake-login"; then exit 1; fi
    else
      echo '{"loggedIn":false,"authMethod":"none"}'
      exit 1
    fi
    ;;
  "auth logout")
    if [ -n "$FAKE_CLAUDE_LOGOUT_LOG" ]; then printf 'CLAUDE_CONFIG_DIR=%s\\n' "$CLAUDE_CONFIG_DIR" >> "$FAKE_CLAUDE_LOGOUT_LOG"; fi
    rm -f "$CLAUDE_CONFIG_DIR/.fake-login"
    echo "Logged out"
    ;;
  "auth login")
    echo "Opening browser to sign in…"
    printf 'If the browser didn%st open, visit: \\033]8;;https://claude.com/cai/oauth/authorize?code=abc&state=xyz\\007https://claude.com/cai/oauth/authorize?code=abc&state=xyz\\033]8;;\\007\\n' "'"
    printf 'Paste code here if prompted > '
    while :; do
      if ! read -r code; then
        sleep 30
        exit 1
      fi
      case "$code" in
        good)
          if [ -f "$FAKE_CLAUDE_LOGIN_IDENTITY_FILE" ]; then
            cp "$FAKE_CLAUDE_LOGIN_IDENTITY_FILE" "$CLAUDE_CONFIG_DIR/.fake-login"
          else
            echo '{"loggedIn":true,"email":"second@example.com","orgId":"org-2","orgName":"Second Org","subscriptionType":"pro"}' > "$CLAUDE_CONFIG_DIR/.fake-login"
          fi
          echo "Logged in"
          exit 0
          ;;
        home)
          if [ -f "$FAKE_CLAUDE_IDENTITY_FILE" ]; then
            cp "$FAKE_CLAUDE_IDENTITY_FILE" "$CLAUDE_CONFIG_DIR/.fake-login"
          else
            echo "$HOME_IDENTITY" > "$CLAUDE_CONFIG_DIR/.fake-login"
          fi
          echo "Logged in"
          exit 0
          ;;
        stale)
          echo "Login failed: Request failed with status code 400" >&2
          exit 1
          ;;
        crash)
          exit 1
          ;;
        hang)
          sleep 30
          exit 1
          ;;
        deny)
          echo "OAuth error: error=access_denied&error_description=user+cancelled"
          exit 1
          ;;
        noid)
          echo "Logged in"
          exit 0
          ;;
        *)
          echo "Invalid code. Please make sure the full code was copied."
          printf 'Paste code here if prompted > '
          ;;
      esac
    done
    ;;
  *)
    echo "fake claude: unsupported $1 $2" >&2
    exit 1
    ;;
esac
`;

const FAKE_SECURITY = `#!/bin/sh
[ ! -f "$FAKE_KEYCHAIN_DIR/renew-mode" ] || exit 44
service=""
account=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -s) service="$2"; shift 2 ;;
    -a) account="$2"; shift 2 ;;
    *) shift ;;
  esac
done
case "$service" in
  "Claude Code-credentials-"*)
    if [ -f "$FAKE_KEYCHAIN_DIR/$service" ]; then
      cat "$FAKE_KEYCHAIN_DIR/$service"
      exit 0
    fi
    ;;
esac
if [ "$service" = "Claude Code-credentials" ]; then
  if [ -n "$account" ]; then
    if [ -n "$FAKE_SECURITY_DENY_ACCOUNT" ]; then
      echo "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." >&2
      exit 44
    fi
    echo '{"claudeAiOauth":{"accessToken":"sk-ant-oat01-FAKE-HOME-ACCT","refreshToken":"sk-ant-ort01-FAKE"}}'
    exit 0
  fi
  echo '{"claudeAiOauth":{"accessToken":"sk-ant-oat01-FAKE-HOME","refreshToken":"sk-ant-ort01-FAKE"}}'
  exit 0
fi
echo "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." >&2
exit 44
`;

const CLEARED_SHELL_VARS = [
  "DISPATCH_GITHUB_API_URL",
  "CLAUDE_CONFIG_DIR",
  "DISPATCH_ACCOUNT_DIRS",
  "DISPATCH_CARD_ID",
  "DISPATCH_HOOK_PORT",
  "DISPATCH_HOOK_TOKEN",
];

/** Must run before the module under test is imported. See docs/adr/test-isolation.md. */
export function isolateEnv(): IsolatedEnv {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-test-"));
  const home = path.join(root, "home");
  const dispatchDir = path.join(root, "dispatch");
  const release = registerCleanup(root, dispatchDir, process.env);
  const binDir = path.join(root, "bin");
  const keychainDir = path.join(root, "keychain");
  fs.mkdirSync(keychainDir, { recursive: true });
  fs.mkdirSync(path.join(home, ".claude", "skills"), { recursive: true });
  fs.mkdirSync(path.join(home, ".claude", "projects"), { recursive: true });
  fs.mkdirSync(path.join(home, ".claude", "statsig"), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude", "settings.json"), "{}\n");
  fs.writeFileSync(path.join(home, ".claude", "history.jsonl"), "");
  fs.writeFileSync(
    path.join(home, ".claude", ".credentials.json"),
    '{"claudeAiOauth":{"accessToken":"sk-ant-oat01-FAKE-HOME-FILE"}}\n',
  );
  fs.writeFileSync(
    path.join(home, ".claude.json"),
    JSON.stringify({
      hasCompletedOnboarding: true,
      theme: "dark",
      oauthAccount: { emailAddress: "home@example.com" },
    }),
  );
  fs.mkdirSync(dispatchDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(dispatchDir, "config.json"),
    JSON.stringify({ linearApiKey: "", port: 4700 }, null, 2) + "\n",
    { mode: 0o600 },
  );
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(path.join(binDir, "claude"), FAKE_CLAUDE, { mode: 0o755 });
  const security = path.resolve(binDir, "security");
  fs.writeFileSync(security, FAKE_SECURITY, {
    mode: 0o755,
  });
  const previous: Record<string, string | undefined> = {
    HOME: process.env.HOME,
    DISPATCH_DIR: process.env.DISPATCH_DIR,
    PATH: process.env.PATH,
    FAKE_KEYCHAIN_DIR: process.env.FAKE_KEYCHAIN_DIR,
    DISPATCH_TEST_SECURITY_BIN: process.env.DISPATCH_TEST_SECURITY_BIN,
  };
  for (const key of CLEARED_SHELL_VARS) {
    previous[key] = process.env[key];
    delete process.env[key];
  }
  process.env.DISPATCH_TEST_SECURITY_BIN = security;
  process.env.FAKE_KEYCHAIN_DIR = keychainDir;
  process.env.HOME = home;
  process.env.DISPATCH_DIR = dispatchDir;
  process.env.PATH = `${binDir}:${process.env.PATH ?? ""}`;
  const cleanup = (): void => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (release) release();
    else fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  };
  return { root, home, dispatchDir, binDir, keychainDir, cleanup };
}

export interface TmuxEnv extends IsolatedEnv {
  canRunRealTmux: boolean;
  killServer(): Promise<void>;
}

/** Call before the first dynamic import of `shared/tmux/tmux.js`. See docs/adr/test-isolation.md. */
export async function isolateTmuxEnv(): Promise<TmuxEnv> {
  const env = isolateEnv();
  process.env.TMUX_TMPDIR = env.root;
  process.env.SHELL = "/bin/zsh";
  delete process.env.TMUX;
  for (const rc of [".zshenv", ".zshrc"]) {
    fs.writeFileSync(path.join(env.home, rc), "");
  }
  const { resolveBinaryPath } = await import("../shared/binary/index.js");
  const canRunRealTmux =
    (await resolveBinaryPath("tmux")) !== null && fs.existsSync("/bin/zsh");
  if (!canRunRealTmux && process.env.CI) {
    throw new Error(
      "CI must provide tmux and /bin/zsh: the shell-session tests may not skip there",
    );
  }
  return {
    ...env,
    canRunRealTmux,
    async killServer() {
      const tmux = await import("../shared/tmux/index.js");
      const { run } = await import("../shared/exec/index.js");
      await run("tmux", [...tmux.TMUX_SERVER_ARGS, "kill-server"]).catch(
        () => undefined,
      );
    },
  };
}

/**
 * Build the REPL body in state folder mode.
 *
 * @remarks The files in `stateDir` drive it, so a QA script changes its state with no access to the pane environment. Keys are read one at a time, so Escape and the arrow keys reach the limit surfaces the way they reach the real CLI.
 */
function stateDirRepl(stateDir: string, refuseContinue: string): string {
  const state = `'${stateDir.replace(/'/g, `'\\''`)}'`;
  return `#!/bin/bash
state=${state}
if [ "$1" = "auth" ] || [ "$1 $2" = "-p /usage" ]; then
  FAKE_CLAUDE_IDENTITY_FILE="$state/identity.json" FAKE_CLAUDE_LOGIN_IDENTITY_FILE="$state/login-identity.json" exec "$(dirname "$0")/claude-auth" "$@"
fi
if [ "$1" = "--version" ]; then
  echo "2.1.289 (Claude Code)"
  exit 0
fi
printf 'CLAUDE_CONFIG_DIR=%s\\t%s\\n' "\${CLAUDE_CONFIG_DIR:-}" "$*" >> "$state/launches.log"
if [ -n "$FAKE_CLAUDE_ARGV_FILE" ]; then printf '%s\\n' "$@" > "$FAKE_CLAUDE_ARGV_FILE"; fi
case " $* " in
  *" --resume missing-"*) echo "No conversation found with session ID: $2"; exit 1 ;;
${refuseContinue}esac
trap 'exit 0' INT
if [ -f "$state/child" ]; then
  sleep 600 &
  echo "$!" > "$state/child"
fi
menu() {
  case "$1" in
    b) options=("Stop and wait for limit to reset" "Wait here, then continue automatically at 10:40am" "Switch to usage credits" "Upgrade your plan") ;;
    b-credits-first) options=("Switch to usage credits" "Upgrade your plan" "Stop and wait for limit to reset" "Wait here, then continue automatically at 10:40am") ;;
    *) options=("Switch to usage credits" "Upgrade your plan") ;;
  esac
}
render() {
  printf '\\033[2J\\033[H'
  case "$shown" in
    busy) echo "* Working... (esc to interrupt)" ;;
    limit-a) echo "Usage limit reached · continuing automatically at 10:40am · esc to cancel" ;;
    limit-b*)
      echo "What do you want to do?"
      echo
      for i in "\${!options[@]}"; do
        if [ "$i" -eq "$cursor" ]; then mark="❯"; else mark=" "; fi
        echo " $mark $((i + 1)). \${options[$i]}"
      done
      ;;
    *) echo "? for shortcuts" ;;
  esac
}
key() {
  printf '%s\\n' "$1" >> "$state/keys.log"
}
shown=""
line=""
cursor=0
while :; do
  if [ -f "$state/limit-mode" ]; then now="limit-$(head -n 1 "$state/limit-mode")"
  elif [ -f "$state/busy" ]; then now=busy
  else now=idle; fi
  if [ "$now" != "$shown" ]; then
    shown=$now
    cursor=0
    menu "\${shown#limit-}"
    render
  fi
  IFS= read -r -s -n 1 -d '' -t 1 ch
  rc=$?
  if [ "$rc" -gt 128 ]; then continue; fi
  if [ "$rc" -ne 0 ]; then sleep 1; continue; fi
  case "$ch" in
    $'\\e')
      IFS= read -r -s -n 2 -t 1 rest
      case "$rest" in
        '[A') key "<Up>"; [ "$cursor" -gt 0 ] && cursor=$((cursor - 1)); render ;;
        '[B') key "<Down>"; [ "$cursor" -lt $((\${#options[@]} - 1)) ] && cursor=$((cursor + 1)); render ;;
        *)
          key "<Esc>"
          case "$shown" in limit-*) rm -f "$state/limit-mode" ;; esac
          ;;
      esac
      ;;
    $'\\r'|$'\\n')
      if [ -n "$line" ]; then key "$line"; else key "<Enter>"; fi
      case "$shown" in
        limit-b*)
          key "selected: \${options[$cursor]}"
          rm -f "$state/limit-mode"
          ;;
      esac
      [ "$line" = "/exit" ] && exit 0
      line=""
      ;;
    *) line="$line$ch" ;;
  esac
done
`;
}

/**
 * Install a fake `claude` REPL on the isolated PATH.
 *
 * @remarks It prints the READY footer, exits on SIGINT like the real one, and refuses a `missing-*` id with Claude's own "No conversation found" message. With `stateDir` it shows `esc to interrupt` while `busy` exists or the limit surface that `limit-mode` names (`a`, `b`, `b-credits-first`, `b-nostop`).
 */
export function writeFakeRepl(
  env: Pick<IsolatedEnv, "binDir">,
  argvFile: string,
  opts: { refuseContinue?: boolean; stateDir?: string } = {},
): void {
  process.env.FAKE_CLAUDE_ARGV_FILE = argvFile;
  const refuseContinue = opts.refuseContinue
    ? `  *" --continue "*) echo "No conversation found to continue"; exit 1 ;;\n`
    : "";
  if (opts.stateDir !== undefined) {
    fs.mkdirSync(opts.stateDir, { recursive: true });
    fs.writeFileSync(path.join(env.binDir, "claude-auth"), FAKE_CLAUDE, {
      mode: 0o755,
    });
    fs.writeFileSync(
      path.join(env.binDir, "claude"),
      stateDirRepl(opts.stateDir, refuseContinue),
      { mode: 0o755 },
    );
    return;
  }
  fs.writeFileSync(
    path.join(env.binDir, "claude"),
    `#!/bin/sh
printf '%s\\n' "$@" > "$FAKE_CLAUDE_ARGV_FILE"
case " $* " in
  *" --resume missing-"*) echo "No conversation found with session ID: $2"; exit 1 ;;
${refuseContinue}esac
echo "? for shortcuts"
trap 'exit 0' INT
while :; do sleep 1; done
`,
    { mode: 0o755 },
  );
}

export function readArgv(file: string): string[] | null {
  return fs.existsSync(file)
    ? fs.readFileSync(file, "utf8").trim().split("\n")
    : null;
}

export async function waitFor(
  probe: () => Promise<boolean>,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await probe()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (await probe()) return;
  throw new Error(`timed out after ${timeoutMs}ms waiting for: ${label}`);
}

export async function loadTestStore() {
  const { store } = await import("../store/board.store.js");
  await store.load();
  return store;
}
