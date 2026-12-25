#!/bin/bash
# Release demo sandbox: a built Dispatch tree with a stub claude, a fresh HOME and its own tmux server.
# The server gets no DISPATCH_*, CLAUDE*, ANTHROPIC_* or GitHub token variables from the calling session.
# usage: release-sandbox.sh start <app-root> <port> <label> | stop <label> | seed <port> [count]
# Every tmux call names the sandbox socket with -S and runs with TMUX unset. A bare tmux client
# follows $TMUX before TMUX_TMPDIR, so inside a Dispatch session it would reach the default server,
# which holds every live session.
set -u
unset TMUX TMUX_PANE
ROOT=${DISPATCH_SANDBOX_ROOT:-${TMPDIR:-/tmp}}

sandbox_of() {
  case "$1" in
    "" | *[!A-Za-z0-9-]*) echo "label must be letters, digits or hyphens" >&2; exit 2;;
  esac
  echo "${ROOT%/}/dsp-rel-$1"
}

socket_of() {
  echo "$1/tmux/tmux-$(id -u)/default"
}

case "${1:-}" in
  start)
    [ $# -eq 4 ] || { echo "usage: release-sandbox.sh start <app-root> <port> <label>"; exit 2; }
    APP=$(cd "$2" && pwd) || exit 1
    PORT=$3
    SB=$(sandbox_of "$4") || exit 2
    [ -f "$APP/dist/server/bootstrap/index.js" ] || { echo "$APP has no dist/server/bootstrap/index.js, run npm run build"; exit 2; }
    [ "$PORT" -gt 48800 ] 2>/dev/null || { echo "port must be above 48800"; exit 2; }
    if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
      echo "port $PORT is held by another process, refusing"; exit 2
    fi
    if [ -f "$SB/server.pid" ] && ps -p "$(cat "$SB/server.pid")" >/dev/null 2>&1; then
      echo "sandbox $SB is running, stop it first"; exit 2
    fi
    [ ${#SB} -lt 70 ] || { echo "sandbox path $SB is too long for a tmux socket"; exit 2; }
    old=$(socket_of "$SB")
    [ -S "$old" ] && tmux -S "$old" kill-server 2>/dev/null
    rm -rf "$SB"
    mkdir -p "$SB/.dispatch" "$SB/bin" "$SB/workspaces" "$SB/tmux"
    chmod 700 "$SB/tmux"
    printf '{"port": %s, "workspaceRoot": "%s/workspaces", "statusChannel": "auto", "updateCheck": false}\n' "$PORT" "$SB" > "$SB/.dispatch/config.json"
    chmod 600 "$SB/.dispatch/config.json"
    printf '#!/bin/sh\nif [ "${1:-}" = "--version" ]; then echo "1.0.0 (stub)"; exit 0; fi\necho "stub claude"; exec sleep 3600\n' > "$SB/bin/claude"
    chmod +x "$SB/bin/claude"
    strip=()
    for v in $(compgen -e); do
      case "$v" in
        DISPATCH_* | CLAUDE* | ANTHROPIC_* | GH_TOKEN | GITHUB_TOKEN | GH_ENTERPRISE_TOKEN | GITHUB_ENTERPRISE_TOKEN) strip+=(-u "$v");;
      esac
    done
    cd "$APP" || exit 1
    env ${strip[@]+"${strip[@]}"} \
      DISPATCH_TEST_SWEEP=own \
      HOME="$SB" TMUX_TMPDIR="$SB/tmux" PATH="$SB/bin:$PATH" NODE_ENV=production \
      nohup node "$APP/dist/server/bootstrap/index.js" > "$SB/server.log" 2>&1 &
    echo $! > "$SB/server.pid"
    for _ in $(seq 1 150); do
      code=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/api/board" 2>/dev/null)
      if [ "$code" = "200" ]; then
        echo "ready pid=$(cat "$SB/server.pid") port=$PORT home=$SB tmux=$(socket_of "$SB")"
        exit 0
      fi
      sleep 0.2
    done
    echo "server did not come up"; tail -20 "$SB/server.log"; exit 1;;
  stop)
    [ $# -eq 2 ] || { echo "usage: release-sandbox.sh stop <label>"; exit 2; }
    SB=$(sandbox_of "$2") || exit 2
    if [ -f "$SB/server.pid" ]; then
      pid=$(cat "$SB/server.pid")
      if ps -p "$pid" -o command= 2>/dev/null | grep -q 'dist/server/bootstrap/index.js'; then
        kids=$(pgrep -P "$pid" | tr "\n" " ")
        [ -n "$kids" ] && kill $kids 2>/dev/null
        kill "$pid" && echo "stopped server $pid${kids:+ and children $kids}"
      fi
      rm -f "$SB/server.pid"
    fi
    sock=$(socket_of "$SB")
    if [ -S "$sock" ]; then
      tmux -S "$sock" kill-server 2>/dev/null && echo "stopped sandbox tmux server $sock"
      rm -f "$sock"
    fi
    exit 0;;
  seed)
    [ $# -ge 2 ] || { echo "usage: release-sandbox.sh seed <port> [count]"; exit 2; }
    PORT=$2
    [ "$PORT" -gt 48800 ] 2>/dev/null || { echo "port must be above 48800"; exit 2; }
    n=${3:-3}
    case "$n" in "" | 0* | *[!0-9]*) echo "count must be a positive number"; exit 2;; esac
    for i in $(seq 1 "$n"); do
      curl -s -o /dev/null -w "%{http_code} " -X POST "http://127.0.0.1:$PORT/api/cards" \
        -H 'content-type: application/json' \
        -d "{\"title\":\"Demo ticket $i\",\"description\":\"Demo card $i for the release recording.\",\"images\":[]}"
    done
    echo;;
  *)
    echo "usage: release-sandbox.sh start <app-root> <port> <label> | stop <label> | seed <port> [count]"; exit 2;;
esac
