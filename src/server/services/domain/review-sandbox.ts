import path from "node:path";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

export interface ReviewSandboxPaths {
  home: string;
  worktree: string;
  readOnly: string[];
  readWrite: string[];
  runsDir: string;
}

const SECRET_DIRS = [
  ".config/gh",
  ".ssh",
  "Library/Keychains",
  ".dispatch/vault",
  ".claude/env-vault",
];

/**
 * Quote a path as an SBPL string literal, or throw when it holds a control byte.
 *
 * @remarks The profile is built as text, so a quote or backslash in a folder name must not end
 * the literal and add a rule.
 */
export function sbplString(value: string): string {
  if ([...value].some((ch) => ch.charCodeAt(0) < 0x20 || ch === "\x7f")) {
    throw new Error("sandbox path contains a control character");
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

const subpaths = (paths: string[]): string =>
  paths.map((p) => `(subpath ${sbplString(p)})`).join(" ");

const literals = (paths: string[]): string =>
  paths.map((p) => `(literal ${sbplString(p)})`).join(" ");

/**
 * Build the Seatbelt profile of a review session: HOME and shared temp hidden, writes, mach
 * services, Apple Events and local sockets closed except the named paths and DNS.
 *
 * @remarks The rule is that nothing unsandboxed may act on a path or a request the session chose:
 * Dispatch runs tmux from user-owned `/opt/homebrew/bin` and git in the worktree, the keychain,
 * cfprefsd and Shortcuts daemons act for any caller, and another process's task port reads its
 * memory. Later rules win in SBPL, so the `.git` entries and the writable roots are denied last.
 */
export function reviewSandboxProfile(paths: ReviewSandboxPaths): string {
  const home = sbplString(paths.home);
  const rules = [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(deny file-read* (subpath ${home}) (subpath "/private/tmp") (subpath "/private/var/folders"))`,
    `(allow file-read-metadata (subpath ${home}) (subpath "/private/tmp") (subpath "/private/var/folders"))`,
    '(allow file-write* (subpath "/dev"))',
  ];
  if (paths.readOnly.length > 0) {
    rules.push(`(allow file-read* ${subpaths(paths.readOnly)})`);
  }
  if (paths.readWrite.length > 0) {
    rules.push(`(allow file-read* file-write* ${subpaths(paths.readWrite)})`);
  }
  rules.push(
    `(allow file-write* (require-all (subpath ${sbplString(paths.runsDir)}) (regex #"/runs/[^/]+/findings\\.json[^/]*$")))`,
    `(deny file-write* ${literals(paths.readWrite)} (require-all (subpath ${sbplString(paths.worktree)}) (regex #"/\\.git(/|$)")))`,
    `(deny file-read* file-write* ${subpaths(SECRET_DIRS.map((d) => path.join(paths.home, d)))})`,
    "(deny mach-lookup)",
    "(deny mach-priv-task-port)",
    "(deny appleevent-send)",
    '(deny network-outbound (remote ip "localhost:*") (remote unix-socket))',
    '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
  );
  return rules.join("\n") + "\n";
}

/** Prefix a launch argv with `sandbox-exec` and the profile inline, so no profile file is left to edit. */
export function sandboxArgv(
  paths: ReviewSandboxPaths,
  argv: string[],
): string[] {
  return [SANDBOX_EXEC, "-p", reviewSandboxProfile(paths), ...argv];
}
