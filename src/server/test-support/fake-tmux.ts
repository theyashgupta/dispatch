import fs from "node:fs";
import path from "node:path";
import type { IsolatedEnv } from "./fixtures.js";

export const IDLE_PANE = "> \n? for shortcuts\n";
export const BUSY_PANE = "* Working... (esc to interrupt)\n";
export const WARMING_ROW =
  "  Haiku 5.5 · medium  │  ░░░░░░░░░░  warming up                                           Advisor Tool (experimental) is on and may use more tokens · /advisor";
export const AUTO_BUSY_FOOTER =
  "  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt · ← 1 agent";
export const AUTO_BUSY_PANE = `──────\n❯\u00a0\n──────\n${AUTO_BUSY_FOOTER}\n`;
export const LIMIT_PANE =
  "Usage limit reached · continuing automatically at 10:40am · esc to cancel\n";
export const NO_STOP_LIMIT_PANE =
  "What do you want to do?\n\n ❯ 1. Switch to usage credits\n   2. Upgrade your plan\n";

/**
 * Put a fake `tmux` and `ps` on the isolated PATH and return the directory that drives them.
 *
 * @remarks State files in the returned `state` directory steer the fakes: `pane` or `pane.<name>` is the capture, `legacy` hides the shell marker, `dead.<name>` ends one tmux session, `dead-once.<name>` answers one `has-session` as gone and then lets the session come back, `stuck` stops a `/exit` from returning the shell, and `at-prompt` puts the shell in the foreground from the start, `cooked` puts the pane tty in cooked mode as rc code does. A typed `--resume` or bare `--dangerously-skip-permissions` launch line blanks the pane for one capture and then restores it unless `sticky` exists, a `--resume` of a `missing-` id shows the no-conversation error, a `C-l` key blanks the pane to a bare prompt until the next launch line restores it unless `no-clear` exists, `launch-once` opens a dialog until Escape, `after-escape` adds one more dialog before the shell, a `launched` file is the screen a launch line leaves behind in place of the pane it found, and the file that `FAKE_TRUST_PROBE` names is copied to `trust-at-launch` at the launch. Each key send (not a literal one) moves the first `next.<name>.<n>` file to `pane.<name>`, so a test scripts how a pane answers its keys.
 */
export function installFakeTmux(env: Pick<IsolatedEnv, "root" | "binDir">): {
  state: string;
  reset: (files?: Record<string, string>) => void;
} {
  const state = path.join(env.root, "fake-tmux");
  fs.mkdirSync(state);
  process.env.FAKE_TMUX_STATE = state;
  fs.writeFileSync(
    path.join(env.binDir, "tmux"),
    `#!/bin/bash
state="$FAKE_TMUX_STATE"
if [ "$1" = "-L" ]; then shift 2; fi
( IFS=$'\\t'; printf '%s\\n' "$*" ) >> "$state/calls.log"
target=""; prev=""
for a in "$@"; do [ "$prev" = "-t" ] && target="$a"; prev="$a"; done
name="\${target#=}"; name="\${name%:}"
pid=$(printf '%s' "$name" | cksum | cut -d' ' -f1)
case "$1" in
  has-session)
    if [ -f "$state/dead-once.$name" ]; then rm "$state/dead-once.$name"; exit 1; fi
    [ -f "$state/dead.$name" ] && exit 1 ;;
  set-environment)
    if [ "$2" = "-u" ]; then rm -f "$state/config.$name"
    elif [ "$4" = CLAUDE_CONFIG_DIR ]; then echo "$5" > "$state/config.$name"; fi
    ;;
  show-environment)
    if [ -z "$4" ]; then
      [ -f "$state/env-error" ] && exit 1
      [ -f "$state/config.$name" ] && echo "CLAUDE_CONFIG_DIR=$(cat "$state/config.$name")"
      exit 0
    fi
    if [ "$4" = CLAUDE_CONFIG_DIR ]; then
      [ -f "$state/env-error" ] && exit 1
      [ -f "$state/config.$name" ] || exit 1
      echo "CLAUDE_CONFIG_DIR=$(cat "$state/config.$name")"
      exit 0
    fi
    if [ "$4" = DISPATCH_SHELL_SESSION ] && [ ! -f "$state/legacy" ]; then
      echo "DISPATCH_SHELL_SESSION=1"
    else
      exit 1
    fi
    ;;
  display-message) echo "$pid" ;;
  capture-pane)
    [ -f "$state/ended.$name" ] && exit 1
    if [ -f "$state/typing-exit.$name" ]; then echo '❯ /exit'; exit 0; fi
    if [ -f "$state/pane.$name" ]; then cat "$state/pane.$name"; else cat "$state/pane"; fi
    if [ -f "$state/polling.$name" ]; then
      for poll in "$state/poll.$name".*; do
        [ -f "$poll" ] && mv "$poll" "$state/pane.$name"
        break
      done
    fi
    if [ -f "$state/after.$name" ]; then mv "$state/after.$name" "$state/pane.$name"; fi
    ;;
  send-keys)
    for lit in "$@"; do :; done
    if [ "$2" = "-l" ] && [ "$lit" = "/exit" ]; then touch "$state/typing-exit.$name"; fi
    if [ "$lit" = "Enter" ] && [ -f "$state/typing-exit.$name" ] && [ ! -f "$state/stuck" ]; then
      rm "$state/typing-exit.$name"
      if [ -f "$state/end-on-exit" ]; then
        touch "$state/dead.$name" "$state/ended.$name"
        exit 0
      fi
      touch "$state/at-prompt.$pid"
    fi
    if [ "$lit" = "Escape" ] && [ -f "$state/dialog.$name" ] && [ ! -f "$state/stuck" ]; then
      if [ -f "$state/after-escape" ]; then
        mv "$state/after-escape" "$state/pane.$name"
        exit 0
      fi
      rm "$state/dialog.$name"
      touch "$state/at-prompt.$pid"
      cp "$state/pane" "$state/pane.$name"
    fi
    if [ "$2" = "-l" ]; then
      case "$lit" in
        *"'--resume' 'missing-"*) echo "No conversation found with session ID" > "$state/pane.$name"; rm -f "$state/cleared.$name" ;;
        *"'--resume'"*|*"'--dangerously-skip-permissions'"*)
          [ -f "$FAKE_TRUST_PROBE" ] && cp "$FAKE_TRUST_PROBE" "$state/trust-at-launch"
          if [ -f "$state/launch-once" ]; then
            mv "$state/launch-once" "$state/pane.$name"
            rm -f "$state/at-prompt" "$state/at-prompt.$pid" "$state/cleared.$name"
            touch "$state/dialog.$name"
            exit 0
          fi
          if [ -f "$state/launched" ]; then src="$state/launched"; elif [ -f "$state/cleared.$name" ]; then src="$state/cleared.$name"; elif [ -f "$state/pane.$name" ]; then src="$state/pane.$name"; else src="$state/pane"; fi
          if [ ! -f "$state/sticky" ]; then
            cp "$src" "$state/after.$name"
            echo "$ launching" > "$state/pane.$name"
          elif [ -f "$state/cleared.$name" ]; then
            cp "$src" "$state/pane.$name"
          fi
          rm -f "$state/cleared.$name"
          ;;
      esac
    fi
    if [ "$2" != "-l" ]; then
      for next in "$state/next.$name".*; do
        if [ -f "$next" ]; then
          rm -f "$state/typing-exit.$name"
          mv "$next" "$state/pane.$name"
        fi
        break
      done
      for key in "$@"; do
        if [ "$key" = "Escape" ]; then
          if [ -f "$state/poll.$name.0" ]; then touch "$state/polling.$name"; fi
          if [ -f "$state/interrupt.$name" ]; then
            cat "$state/interrupt.$name" >> "$state/transcript.$name"
            rm "$state/interrupt.$name"
          fi
        fi
        if [ "$key" = "C-l" ] && [ ! -f "$state/no-clear" ]; then
          if [ -f "$state/pane.$name" ]; then cp "$state/pane.$name" "$state/cleared.$name"; else cp "$state/pane" "$state/cleared.$name"; fi
          echo '$ ' > "$state/pane.$name"
        fi
      done
    fi
    ;;
esac
exit 0
`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(env.binDir, "ps"),
    `#!/bin/sh
for a in "$@"; do pid="$a"; done
if [ -f "$FAKE_TMUX_STATE/at-prompt.$pid" ] || [ -f "$FAKE_TMUX_STATE/at-prompt" ]; then echo "1 1"; else echo "1 2"; fi
`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(env.binDir, "stty"),
    `#!/bin/sh
if [ -f "$FAKE_TMUX_STATE/cooked" ]; then echo "lflags: icanon echo"; else echo "lflags: -icanon echo"; fi
`,
    { mode: 0o755 },
  );
  const reset = (files: Record<string, string> = {}): void => {
    for (const name of fs.readdirSync(state)) fs.rmSync(path.join(state, name));
    fs.writeFileSync(path.join(state, "pane"), IDLE_PANE);
    for (const [name, body] of Object.entries(files)) {
      fs.writeFileSync(path.join(state, name), body);
    }
  };
  reset();
  return { state, reset };
}
