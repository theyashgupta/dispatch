import { EventEmitter } from "node:events";
import type { TunnelState } from "../../../shared/types.js";
import {
  killTunnel,
  onTunnelDrop,
  spawnTunnel,
} from "../../adapters/cloudflared.js";
import { checkCloudflaredPresence } from "../infra/preflight.js";
import { clearToken, mintToken } from "../infra/remote-auth.js";

let status: TunnelState = { status: "off" };

export function visibleTunnelState(
  state: TunnelState,
  local: boolean,
): TunnelState {
  if (local) return state;
  if (state.status === "on") return { status: "on", url: state.url };
  if (state.status === "error")
    return { status: "error", message: "Tunnel unavailable" };
  return state;
}

/**
 * Monotonic enable epoch. Captured at the start of every {@link enableTunnel} and bumped by both a
 * new enable and {@link disableTunnel}; an in-flight enable whose captured value no longer matches
 * after an `await` has been superseded and MUST NOT commit `on`/mint a token — the fail-closed
 * guard that stops a Disable clicked during `starting` from being silently undone when the slow
 * `spawnTunnel` finally resolves.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
let epoch = 0;

export const tunnelEmitter = new EventEmitter();

function setStatus(next: TunnelState): void {
  status = next;
  tunnelEmitter.emit("change", status);
}

export function getTunnelState(): TunnelState {
  return status;
}

/**
 * The real, currently-live public tunnel hostname, or null when no tunnel is up.
 *
 * @remarks Once cloudflared's sentinel rewrites every tunnel request's `Host`, the gate can no
 * longer trust `req.headers.host` for a non-loopback request and must compare against this
 * instead.
 */
export function getKnownPublicHost(): string | null {
  return status.status === "on" ? new URL(status.url).host : null;
}

/**
 * Enable the tunnel: lazily check `cloudflared` presence, spawn it against `localPort`, mint a
 * fresh token, and transition to `on`. Re-entry-guarded — a call while already `starting`/`on` is
 * a no-op, mirroring `start-session.ts`'s in-flight guard. Additionally epoch-guarded across every
 * `await`: if a concurrent {@link disableTunnel} (or newer enable) bumped {@link epoch} while this
 * call was awaiting the ~8s cold start, it bails without committing `on` and kills the child it
 * spawned, so a Disable clicked during `starting` can never be silently reactivated. On a later
 * unexpected child exit (the adapter's `onTunnelDrop` callback), transitions to `error` with no
 * auto-retry — the user re-toggles for a fresh tunnel (locked decision).
 * @remarks T-74-05: the token is minted fresh on every enable and never reused across a
 * disable/re-enable cycle, in memory only.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export async function enableTunnel(localPort: number): Promise<void> {
  if (status.status === "starting" || status.status === "on") return;
  const myEpoch = ++epoch;
  setStatus({ status: "starting" });

  const presence = await checkCloudflaredPresence();
  if (myEpoch !== epoch) return;
  if (!presence.present) {
    setStatus({
      status: "binary-missing",
      installHint: presence.hint ?? "brew install cloudflared",
    });
    return;
  }

  try {
    const url = await spawnTunnel(localPort);
    if (myEpoch !== epoch) {
      killTunnel();
      return;
    }
    const code = mintToken();
    setStatus({ status: "on", url, code });
    onTunnelDrop(() => {
      clearToken();
      setStatus({
        status: "error",
        message: "cloudflared exited unexpectedly",
      });
    });
  } catch {
    if (myEpoch !== epoch) return;
    clearToken();
    setStatus({ status: "error", message: "Tunnel start failed" });
  }
}

/**
 * Kill the tunnel child, clear the token, and reset to `off`. Idempotent. Bumps {@link epoch}
 * first so any enable still awaiting its cold start is invalidated and cannot resurrect the tunnel.
 * @remarks T-74-05: `clearToken()` runs synchronously here, so `hasValidSession` starts rejecting
 * every outstanding cookie the instant disable/shutdown is called, independent of how long
 * cloudflared itself takes to actually exit.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export function disableTunnel(): void {
  epoch++;
  onTunnelDrop(null);
  killTunnel();
  clearToken();
  setStatus({ status: "off" });
}
