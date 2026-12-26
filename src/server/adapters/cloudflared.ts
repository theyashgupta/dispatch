import { spawn, execFile, type ChildProcess } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { sweepScope } from "../../shared/test-process.js";
import { DISPATCH_INSTANCE_ID } from "../store/data-dir.js";

const execFileP = promisify(execFile);

const TUNNEL_HOST_SENTINEL = "dispatch.invalid";

/** The reserved suffix keeps tunnel requests remote even when the client spoofs Host. */
function tunnelHost(id: string): string {
  return `${id}.${TUNNEL_HOST_SENTINEL}`;
}

export const TUNNEL_HOST = tunnelHost(DISPATCH_INSTANCE_ID);

const TUNNEL_URL_RE = /https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/;

const TUNNEL_PARSE_TIMEOUT_MS = 15_000;

let child: ChildProcess | null = null;

let onDropCallback: (() => void) | null = null;

export function onTunnelDrop(cb: (() => void) | null): void {
  onDropCallback = cb;
}

/** Spawn `cloudflared` against the local origin. See docs/adr/tunnel-lifetime.md. */
export function spawnTunnel(
  localPort: number,
  launch = (args: string[]): ChildProcess =>
    spawn("cloudflared", args, {
      detached: false,
      stdio: ["ignore", "ignore", "pipe"],
    }),
): Promise<string> {
  if (child) {
    return Promise.reject(
      new Error(
        "cloudflared child already tracked, refusing to spawn a second",
      ),
    );
  }
  const proc = launch([
    "tunnel",
    "--url",
    `http://127.0.0.1:${localPort}`,
    "--http-host-header",
    TUNNEL_HOST,
    "--no-autoupdate",
  ]);
  child = proc;

  return new Promise((resolve, reject) => {
    let buf = "";
    let settled = false;

    const settle = () => {
      settled = true;
      clearTimeout(timer);
      proc.stderr?.off("data", onData);
    };

    const killProc = () => {
      try {
        proc.kill("SIGTERM");
      } catch {}
      if (child === proc) child = null;
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settle();
      killProc();
      reject(new Error("cloudflared did not report a URL within 15s"));
    }, TUNNEL_PARSE_TIMEOUT_MS);

    const onData = (d: Buffer) => {
      if (settled) return;
      buf += d.toString();
      const m = buf.match(TUNNEL_URL_RE);
      if (!m) return;
      settle();
      buf = "";
      if (child !== proc) {
        killProc();
        reject(
          new Error("cloudflared tunnel superseded before it reported a URL"),
        );
        return;
      }
      resolve(m[0]);
    };
    proc.stderr?.on("data", onData);

    proc.once("error", (err) => {
      if (settled) return;
      settle();
      if (child === proc) child = null;
      reject(err);
    });

    proc.once("exit", (code) => {
      if (!settled) {
        settle();
        if (child === proc) child = null;
        reject(new Error(`cloudflared exited early (${code}): ${buf}`));
        return;
      }
      if (child === proc) {
        child = null;
        onDropCallback?.();
      }
    });
  });
}

export function killTunnel(): void {
  if (child) {
    try {
      child.kill("SIGTERM");
    } catch {}
    child = null;
  }
}

const tunnelProcesses = {
  id: DISPATCH_INSTANCE_ID,
  read: async () =>
    (await execFileP("ps", ["-axww", "-o", "pid=,command="])).stdout,
  stop: (pid: number): void => {
    process.kill(pid, "SIGTERM");
  },
};

/** A crashed boot can leave a public tunnel open, so never adopt one. */
export async function sweepStrayTunnels(
  tools = tunnelProcesses,
): Promise<number> {
  const scope = sweepScope();
  if (scope === "none") return 0;
  let out: string;
  try {
    out = await tools.read();
  } catch {
    return 0;
  }
  let killed = 0;
  const foreign: number[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(.*)$/);
    if (!m) continue;
    const pid = Number(m[1]);
    if (pid === process.pid || pid === process.ppid) continue;
    const argv = m[2].trim().split(/\s+/);
    if (path.basename(argv[0]) !== "cloudflared") continue;
    const flag = argv.indexOf("--http-host-header");
    if (flag < 0) continue;
    const host = argv[flag + 1];
    if (host === TUNNEL_HOST_SENTINEL) {
      if (scope !== "all") continue;
    } else if (host !== tunnelHost(tools.id)) {
      if (host && /^[a-f0-9]{12}\.dispatch\.invalid$/.test(host))
        foreign.push(pid);
      continue;
    }
    try {
      tools.stop(pid);
      killed++;
    } catch {}
  }
  if (foreign.length) {
    console.warn(
      `[cloudflared] Kept ${foreign.length} foreign tunnel processes (PIDs ${foreign.join(", ")}). A crash may have left public URLs open. Check each PID and stop the process if unused.`,
    );
  }
  return killed;
}
