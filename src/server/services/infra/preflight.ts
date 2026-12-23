import { accessSync, constants, readFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  PreflightReport,
  PrerequisiteStatus,
} from "../../../shared/types.js";
import { run, runInherit } from "../../shared/exec/index.js";
import {
  resolveBinaryPath,
  resolveWithPrefixes,
} from "../../shared/binary/index.js";
import { probeStorageHealth } from "../../store/board-db.js";

export const REQUIRED_BINARIES = ["tmux", "ttyd", "git", "claude"] as const;

const INSTALLABLE_BINARIES = ["tmux", "ttyd", "git"] as const;

const CLAUDE_HINT = "install Claude Code: https://docs.claude.com/claude-code";

const GENERIC_HINTS: Record<string, string> = {
  tmux: "install tmux via your platform's package manager or build from source",
  ttyd: "install ttyd: https://github.com/tsl0922/ttyd/releases",
  git: "install git: https://git-scm.com/downloads",
};

const LINUX_MANAGERS = ["apt-get", "dnf", "pacman", "zypper", "apk"] as const;

const LINUX_INSTALL_VERB: Record<string, string[]> = {
  "apt-get": ["install"],
  dnf: ["install"],
  pacman: ["-S"],
  zypper: ["install"],
  apk: ["add"],
};

export interface InstallCommand {
  display: string;
  cmd: string;
  args: string[];
}

function onPathSync(name: string): boolean {
  const dirs = (process.env.PATH ?? "").split(delimiter);
  for (const dir of dirs) {
    if (!dir) continue;
    try {
      accessSync(join(dir, name), constants.X_OK);
      return true;
    } catch {}
  }
  return false;
}

function detectPlatform(): "darwin" | "linux" | "other" {
  if (process.platform === "darwin") return "darwin";
  if (process.platform === "linux") return "linux";
  return "other";
}

function detectPackageManager(os: "darwin" | "linux" | "other"): string | null {
  if (os === "darwin") return "brew";
  if (os === "linux") {
    for (const mgr of LINUX_MANAGERS) {
      if (onPathSync(mgr)) return mgr;
    }
  }
  return null;
}

/** Resolve the exact install command. See docs/adr/setup-checks.md. */
export function installArgv(target: string): InstallCommand | null {
  if (!INSTALLABLE_BINARIES.some((name) => name === target)) return null;
  const manager = detectPackageManager(detectPlatform());
  if (manager === "brew") {
    if (target === "git") {
      return {
        display: "xcode-select --install  (or: brew install git)",
        cmd: "brew",
        args: ["install", "git"],
      };
    }
    return {
      display: `brew install ${target}`,
      cmd: "brew",
      args: ["install", target],
    };
  }
  const verb = manager ? LINUX_INSTALL_VERB[manager] : undefined;
  if (manager && verb) {
    const args = [...verb, target];
    return { display: `${manager} ${args.join(" ")}`, cmd: manager, args };
  }
  return null;
}

function statusFor(name: string, present: boolean): PrerequisiteStatus {
  if (name === "claude") {
    return {
      name,
      present,
      hint: present ? null : CLAUDE_HINT,
      installable: false,
      command: null,
    };
  }
  const argv = installArgv(name);
  const command = argv ? argv.display : (GENERIC_HINTS[name] ?? null);
  return {
    name,
    present,
    hint: present ? null : command,
    installable: true,
    command: present ? null : command,
  };
}

/**
 * Read the supported Node floor from the nearest ancestor package.json.
 *
 * @remarks It resolves in both `dist/` and `src/`.
 */
function readNodeFloor(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    try {
      const pkg = JSON.parse(
        readFileSync(join(dir, "package.json"), "utf8"),
      ) as {
        name?: string;
        engines?: { node?: string };
      };
      if (pkg.name) return pkg.engines?.node ?? ">=0.0";
    } catch {}
    dir = dirname(dir);
  }
  return ">=0.0";
}

function nodeOk(current: string, floor: string): boolean {
  const [cMaj, cMin] = current.split(".").map(Number);
  const m = floor.match(/(\d+)\.(\d+)/);
  if (!m) return true;
  const fMaj = Number(m[1]);
  const fMin = Number(m[2]);
  return cMaj > fMaj || (cMaj === fMaj && cMin >= fMin);
}

/** The prerequisite / Node-version / storage-health status. See docs/adr/setup-checks.md. */
export async function probePreflight(): Promise<PreflightReport> {
  const os = detectPlatform();
  const packageManager = detectPackageManager(os);
  const binaries = await Promise.all(
    REQUIRED_BINARIES.map(async (name) =>
      statusFor(name, (await resolveBinaryPath(name)) != null),
    ),
  );
  const version = process.versions.node;
  const floor = readNodeFloor();
  return {
    binaries,
    node: { version, floor, ok: nodeOk(version, floor) },
    storage: probeStorageHealth(),
    platform: { os, packageManager },
  };
}

/** Called only from the tunnel enable path. See docs/adr/setup-checks.md. */
export async function checkCloudflaredPresence(): Promise<PrerequisiteStatus> {
  const present = (await resolveBinaryPath("cloudflared")) != null;
  return {
    name: "cloudflared",
    present,
    hint: present ? null : "brew install cloudflared",
    installable: false,
    command: null,
  };
}

async function reprobeStatus(target: string): Promise<PrerequisiteStatus> {
  return statusFor(target, (await resolveWithPrefixes(target)) != null);
}

/** Run the install for `target`. See docs/adr/setup-checks.md. */
export async function runInstall(
  target: string,
  opts: { interactive: boolean },
): Promise<{ ok: boolean; command: string; status: PrerequisiteStatus }> {
  const binary = INSTALLABLE_BINARIES.find((name) => name === target);
  if (!binary) throw new Error("Unsupported install target.");
  const argv = installArgv(binary);
  if (!argv) {
    return { ok: false, command: "", status: await reprobeStatus(binary) };
  }
  let ok: boolean;
  if (opts.interactive) {
    ok = (await runInherit(argv.cmd, argv.args)) === 0;
  } else {
    try {
      await run(argv.cmd, argv.args);
      ok = true;
    } catch {
      ok = false;
    }
  }
  return { ok, command: argv.display, status: await reprobeStatus(binary) };
}
