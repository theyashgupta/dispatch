#!/bin/bash
set -euo pipefail

refuse() {
  printf '%s\n' "$1" >&2
  exit 1
}

unset CDPATH
cd -P "$(dirname "$0")/.."
real=${HOME%/app-lab/home}
[[ "$real" == /* ]] || refuse "Set HOME to an absolute path."
home="$real/app-lab/d"
data="$home/data"
sockets="$home/tmux"
config="$data/config.json"

for item in "$real/app-lab" "$home" "$data" "$sockets" "$config" "$home/.claude" "$home/.claude.json" "$home/dispatch-workspaces"; do
  [[ ! -L "$item" ]] || refuse "Remove the symbolic link at $item before you use this home."
done
umask 077
mkdir -p "$home"
[[ ! "$home" -ef "$real" ]] || refuse "The second home must differ from the account home."

keychains=$(HOME="$home" security list-keychains) || refuse "Cannot list keychains for the second home."

server_path="/opt/homebrew/bin:$real/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
bins=("$real"/.nvm/versions/node/*/bin)
if [[ -d "${bins[0]}" ]]; then
  newest=$(printf '%s\n' "${bins[@]}" | sort -V | tail -n 1)
  server_path="$newest:$server_path"
fi

validate_paths_and_read_port() {
  env -i HOME="$home" PATH="$server_path" node - "$config" "$keychains" <<'NODE'
const fs = require("node:fs");
const [, , config, keychains] = process.argv;
const home = process.env.HOME;

function refuse(message) {
  console.error(message);
  process.exit(1);
}

function checkPath(name, label) {
  if (!name.startsWith(home + "/")) refuse(`The ${label} is outside the second home.`);
  let current = home;
  for (const part of name.slice(home.length + 1).split("/")) {
    if (part === "..") refuse(`The ${label} path can leave the second home.`);
    current += "/" + part;
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      refuse(`The ${label} path contains a symbolic link.`);
    }
  }
}

for (const line of keychains.split("\n")) {
  const name = line.trim().replace(/^"([^"]+)"$/, "$1");
  if (!name || name === "/Library/Keychains/System.keychain") continue;
  checkPath(name, "keychain");
}

let port = 4720;
if (fs.existsSync(config)) {
  let workspaceRoot;
  try {
    ({ port, workspaceRoot } = JSON.parse(fs.readFileSync(config, "utf8")));
  } catch {
    refuse("Cannot read config.json. Check the file.");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    refuse("Set a port from 1 to 65535 in config.json.");
  }
  if (port === 4700) {
    refuse("Port 4700 is reserved for the first server. Set a different port in config.json.");
  }
  if (typeof workspaceRoot === "string" && workspaceRoot.trim()) {
    checkPath(workspaceRoot.trim(), "workspace folder");
  }
}
console.log(port);
NODE
}

port=$(validate_paths_and_read_port)

if listeners=$(lsof -nP -iTCP:"$port" -sTCP:LISTEN 2>&1); then
  refuse "Port $port is in use. Stop the other listener or change the port in $config."
elif [[ $? != 1 || -n "$listeners" ]]; then
  refuse "Cannot check port $port with lsof."
fi

mkdir -p "$data" "$sockets"
if [[ ! -e "$config" ]]; then
  (set -C; printf '{"port": 4720}\n' > "$config")
fi

exec env -i HOME="$home" DISPATCH_DIR="$data" DISPATCH_TEST_SWEEP=own \
  GIT_SSH_COMMAND=/usr/bin/false TMUX_TMPDIR="$sockets" \
  USER="${USER-}" LOGNAME="${LOGNAME-}" SHELL="${SHELL-}" TERM="${TERM-}" LANG="${LANG-}" \
  PATH="$server_path" npm run start
