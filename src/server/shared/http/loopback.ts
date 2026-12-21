import type { IncomingMessage } from "node:http";

/**
 * A hostname is local iff it is loopback.
 *
 * @remarks Defends against DNS-rebinding to an external name.
 */
function hostnameIsLocal(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

/**
 * Check that the Origin host and port match the Host header.
 *
 * @remarks A browser sends the Origin of its own page. For a same-origin
 * request, the host and port match the Host header. A page on another port
 * sends a different port.
 */
export function originMatchesHostHeader(
  origin: string | URL,
  host: string,
): boolean {
  const url = typeof origin === "string" ? URL.parse(origin) : origin;
  return url?.host === host.toLowerCase();
}

/**
 * A request is accepted only when both the Origin (if the browser sent one) and the
 * Host header resolve to loopback. curl / same-origin tools that omit Origin are allowed;
 * a cross-origin browser request (foreign Origin) or a rebinding Host is rejected.
 *
 * @remarks Typed at `IncomingMessage` (not Express's `Request`) so the same function composes,
 * byte-for-byte, into both the Express app pipeline and the raw `http.Server` upgrade handler —
 * Express's `Request` is structurally assignable to `IncomingMessage`, so no call site changes.
 *
 * SECURITY: the loopback-vs-remote verdict is Host-header-based BY DESIGN, not socket-based. The
 * server binds `127.0.0.1` and a Phase-74 `cloudflared` sidecar also connects over loopback, so
 * `req.socket.remoteAddress` cannot distinguish a local browser from tunnel-forwarded traffic —
 * both arrive on a loopback socket. This classifier is therefore sound ONLY while the server is
 * loopback-bound with NO active tunnel. Before any tunnel ships, Phase 74 MUST make tunnel traffic
 * always present a NON-loopback Host (a `cloudflared --http-host-header` sentinel, or a dedicated
 * internal tunnel port the gate always treats as remote) and live-verify that a spoofed
 * `Host: 127.0.0.1` through the real tunnel is rejected. Do not treat this predicate as the public
 * trust boundary until that hard-block is closed.
 * @see docs/ARCHITECTURE.md#known-residuals
 */
export function isLocalRequest(req: IncomingMessage): boolean {
  const { host, origin } = req.headers;
  if (host !== undefined) {
    const hostname = host.replace(/:\d+$/, "").toLowerCase();
    if (!hostnameIsLocal(hostname)) return false;
  }
  if (origin === undefined) return true;
  const url = URL.parse(origin);
  if (!url || !hostnameIsLocal(url.hostname)) return false;
  return host === undefined || originMatchesHostHeader(url, host);
}
