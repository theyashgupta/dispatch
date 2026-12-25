import type { Card } from "../../shared/types.js";
import { CODEX_VIEW_PREFIX } from "../shared/tmux/index.js";
import http from "node:http";
import net from "node:net";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { Request, Response } from "express";
import { store } from "../store/board.store.js";
import { armFlickTelemetry, telemetryOn } from "./terminal-telemetry.js";
import { getLiveTtydPort } from "./ttyd.js";
import { ALL_BOARDS } from "../../shared/board-key.js";

const UPSTREAM_TIMEOUT_MS = 10_000;

function rejectUpgrade(socket: Duplex, status: string): void {
  if (socket.destroyed) return;
  socket.end(`HTTP/1.1 ${status}\r\n\r\n`);
}

const PR_REVIEW_SESSION = /^dsp-pr-[a-z0-9-]+$/;

/**
 * Resolve a session id to its currently-live loopback ttyd port. See docs/adr/terminal-forwarding.md.
 *
 * @remarks T-72-01: the id is only an equality key, never put in a shell command, path or regex.
 */
function resolveLiveTtydPort(
  id: string,
  cards: () => Pick<Card, "sessions">[] = () => store.listCards(ALL_BOARDS),
  livePort = getLiveTtydPort,
): number | null {
  if (id.trim().length === 0) return null;
  if (PR_REVIEW_SESSION.test(id)) return livePort(id);
  const pair = store
    .sessionsWithTmux(ALL_BOARDS)
    .find((p) => p.session.id === id);
  if (pair) return livePort(pair.session.tmuxSession);
  for (const card of cards()) {
    const session = card.sessions?.find((s) => s.id === id);
    if (
      session?.provider === "codex" &&
      session.viewSession === CODEX_VIEW_PREFIX + id
    )
      return livePort(session.viewSession);
  }
  return null;
}

/** Forward one HTTP request to the session's live loopback ttyd port. See docs/adr/terminal-forwarding.md. */
export function httpForward(req: Request, res: Response, port: number): void {
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port,
      method: req.method,
      path: req.originalUrl,
      headers: { ...req.headers, host: `127.0.0.1:${port}` },
      timeout: UPSTREAM_TIMEOUT_MS,
      agent: false,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );
  upstream.on("timeout", () => upstream.destroy(new Error("upstream timeout")));
  upstream.on("error", () => {
    if (!res.headersSent) res.status(502).end();
    else res.destroy();
  });
  res.on("close", () => {
    if (!res.writableFinished) upstream.destroy();
  });
  const framesBody =
    req.headers["content-length"] !== undefined ||
    req.headers["transfer-encoding"] !== undefined;
  if (framesBody) req.pipe(upstream);
  else upstream.end();
}

/**
 * WS-upgrade forward. See docs/adr/terminal-forwarding.md.
 *
 * @remarks T-72-03: write the raw headers and the buffered head bytes first, in that order.
 * `UPSTREAM_TIMEOUT_MS` bounds only the wait for the FIRST byte back from ttyd and is cleared
 * on the first `data` event so an established, merely-idle interactive session is never killed
 * for silence. Client disconnect (`close`) is wired to abort the upstream leg immediately.
 */
export function upgradeForward(
  req: IncomingMessage,
  clientSocket: Duplex,
  head: Buffer,
  port: number,
): void {
  const upstream = net.connect(port, "127.0.0.1", () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    }
    upstream.write(lines.join("\r\n") + "\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
    if (telemetryOn) armFlickTelemetry(clientSocket, upstream);
  });
  upstream.setTimeout(UPSTREAM_TIMEOUT_MS);
  upstream.once("timeout", () =>
    upstream.destroy(new Error("upstream handshake timeout")),
  );
  upstream.once("data", () => upstream.setTimeout(0));
  upstream.on("error", () => clientSocket.destroy());
  clientSocket.on("error", () => upstream.destroy());
  clientSocket.on("close", () => upstream.destroy());
}

/** Resolves `:id` from the URL itself. See docs/adr/terminal-forwarding.md. */
export function terminalProxyUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): void {
  const match = req.url?.match(/^\/sessions\/([^/]+)\/terminal(?:\/|$)/);
  const id = decodeSegment(match?.[1]);
  const port = id != null ? resolveLiveTtydPort(id) : null;
  if (port == null) {
    rejectUpgrade(socket, "404 Not Found");
    return;
  }
  upgradeForward(req, socket, head, port);
}

/**
 * `decodeURIComponent` throws on a malformed percent-encoding.
 *
 * @remarks Treat that the same as "no id" (resolves to a 404) rather than crashing the
 * raw-upgrade handler on untrusted input.
 */
function decodeSegment(raw: string | undefined): string | null {
  if (raw == null) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export { resolveLiveTtydPort, rejectUpgrade };
