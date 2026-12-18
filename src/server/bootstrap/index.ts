import { ALL_BOARDS } from "../../shared/board-key.js";
import {
  serverVersionHeader,
  startAutoUpdate,
  markStarting,
  markBooted,
} from "../modules/updates/index.js";
import { listAccountSessions } from "../services/orchestration/claude-account-ops.js";
import { streamsBusy } from "../services/orchestration/stream-session.js";
import { cardInputBusy } from "../services/orchestration/session-input.js";
import { cardLocked } from "../services/orchestration/card-lock.js";
import { readPaneActivity } from "../modules/providers/index.js";
import { publishActiveActivity } from "../shared/session-activity.js";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import express from "express";
import { StartupError } from "./binary-check.js";
import { loadConfig } from "./config.js";
import { store } from "../store/board.store.js";
import { setBoardRepository } from "../store/board-repository.js";
import { apiRouter } from "../routes/index.js";
import {
  isRequestAllowed,
  remoteAuthRouter,
} from "../routes/remote-auth-gate.js";
import { sweepStrayTunnels } from "../adapters/cloudflared.js";
import { disableTunnel } from "../services/orchestration/tunnel.js";
import { stopChildren } from "./shutdown.js";
import { terminalProxyRouter } from "../routes/terminal-proxy.route.js";
import { viewerPageRouter } from "../routes/viewer-page.route.js";
import { httpErrorHandler } from "../shared/http/index.js";
import {
  rejectUpgrade,
  terminalProxyUpgrade,
} from "../adapters/terminal-proxy.js";
import { probePreflight } from "../services/infra/preflight.js";
import { loadManagedDefault } from "../services/orchestration/claude-accounts.js";
import {
  onDefaultUsageRefreshed,
  startUsagePollLoop,
} from "../services/orchestration/claude-usage.js";
import {
  checkDefaultIdentity,
  startDefaultIdentityWatch,
} from "../services/orchestration/default-identity-watch.js";
import {
  loadOrCreateVapidKeys,
  sendPushForCard,
  startPushoverWatch,
} from "../modules/push/index.js";
import {
  paneMarkerGone,
  paneMarkerSeen,
  paneOutputSeen,
  permissionWaitOf,
  readListedSession,
  startCardStatus,
  startCardWatchdog,
} from "../modules/card-status/index.js";
import { startChats } from "../modules/chats/index.js";
import {
  VAPID_KEYS_PATH,
  getCrossSessionInbound,
  setHooksRuntime,
  setOrchestrationConfig,
} from "../shared/config/index.js";
import {
  checkHooksCapability,
  installHookArtifacts,
} from "../modules/vault/index.js";
import { installPtyShim } from "./pty-shim-setup.js";
import {
  ensureHyperlinksTerminalFeature,
  ensureNoAltScreenOverride,
} from "../shared/tmux/index.js";
import { unregisterHookToken } from "../services/orchestration/hook-tokens.js";
import { reapActivityThrottle } from "../services/orchestration/hook-events.js";
import { seedPlaybooks } from "../modules/playbooks/index.js";
import { onItemsResolved, startEnabledPollers } from "../adapters/poller.js";
import { askBusy } from "../modules/ask/index.js";
import { ownedChildrenBusy } from "../shared/exec/index.js";
import { granolaBusy, startGranolaRound } from "../modules/meetings/index.js";
import { startArtifactDetectionLoop } from "../adapters/artifact-detect.js";
import {
  buildRegistry,
  setCredentialResolver,
  setGithubReposReader,
  setMacCalendarReader,
} from "../sources/registry.js";
import { readMacEvents } from "../adapters/calendar-mac.js";
import { resolveIcalCredential } from "../services/orchestration/calendar.js";
import { resolveGithubToken } from "../services/orchestration/github-token.js";
import { githubReposReader } from "../services/orchestration/github-repos.js";
import {
  setPaneSink,
  setPaneStatusSink,
  startMarkerWatcher,
} from "../adapters/markers/watcher.js";
import { reconcileSessions } from "./reconcile.js";
import { resolveEditors } from "../adapters/editors.js";
import {
  isPackagedInstall,
  startUpdateCheckLoop,
} from "../services/orchestration/update.js";
import { startCleanupScheduler } from "../services/orchestration/cleanup-scheduler.js";
import { startPendingMoveSweep } from "../services/orchestration/session-account-apply.js";
import { startLoopProgressReader } from "../services/orchestration/loop-progress-reader.js";
import {
  dispatchWorks,
  observePermissionDialog,
  supervisePane,
  superviseLost,
} from "../services/orchestration/supervisor-registry.js";
import { configDirOf } from "../services/orchestration/supervisor-transcript.js";
import { startSupervisorPass } from "../services/orchestration/supervisor-pass.js";
import { resumeLostAtBoot } from "../services/orchestration/supervisor-boot.js";
import {
  removeOrchestratorCardsOnUpgrade,
  stopDoneCardsOnUpgrade,
} from "../services/orchestration/done-stop.js";
import {
  checkLiveReviews,
  listReviews,
  reviewActionBusy,
  resumeReviewsAtBoot,
  startPrReviewTick,
} from "../services/orchestration/pr-review-session.js";
import {
  onPausedPidsReleased,
  pauseEmitter,
} from "../services/orchestration/pause-card.js";
import { startMemoryGovernor } from "../services/orchestration/memory-governor.js";
import { probeResume } from "../services/orchestration/resume-probe.js";
import { startAccountChain } from "../services/orchestration/account-chain.js";
import { healServicePlist } from "../services/orchestration/service.js";
import type { ActivityEvent } from "../../shared/types.js";
import {
  DEFAULT_CLEANUP_DELAY_DAYS,
  DEFAULT_ARCHIVE_RETENTION_DAYS,
  DEFAULT_POLL_INTERVAL_MS,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
} from "../../shared/types.js";
import { SESSION_ATTACHMENTS_TOTAL_BYTES } from "../../shared/session-attachments.js";

const DEFAULT_PORT = 4700;
const ATTACHMENT_BODY_LIMIT = Math.ceil(
  MAX_ATTACHMENTS * MAX_ATTACHMENT_BYTES * 1.4,
);
const SESSION_INPUT_BODY_LIMIT =
  Math.ceil((SESSION_ATTACHMENTS_TOTAL_BYTES * 4) / 3) + 64 * 1024;
const BODY_TOO_LARGE = "The request is too large. Send fewer or smaller files.";

/**
 * Absolute path to the built SPA, resolved relative to this module so it is
 * `dist/web` when running the emitted `dist/server/bootstrap/index.js` and `src/web`
 * in dev — the sibling `../../web` shape is identical in both layouts and independent of cwd.
 */
const webRoot = fileURLToPath(new URL("../../web", import.meta.url));

/**
 * Basenames under `webRoot` exempted from the production static handler's default 1-year
 * immutable cache.
 *
 * @remarks
 * Everything else under `webRoot` is served with `maxAge: "1y", immutable: true`; an immutably
 * cached service worker would never re-fetch, so a later `sw.js` fix would never reach an
 * already-installed client.
 */
const NO_CACHE_BASENAMES = new Set(["index.html", "sw.js"]);

/**
 * Serve the built SPA's index.html for client-routed deep links in production. Registered after
 * the API router and guarded on GET + non-`/api/` paths so it never shadows `/api/*` or the SSE
 * stream: an unknown `/api/*` still gets Express's default 404 rather than HTML. Sent no-cache so
 * a rebuilt asset graph is always re-fetched (hashed assets under assets/ stay immutable). Served
 * via the `root` option (never a joined absolute path): send's dotfile policy inspects every
 * segment of a bare absolute path, so an npx install under `~/.npm/_npx/...` (or nvm's
 * `~/.nvm/...`) 404s on the `.npm` segment; with `root` set, only the relative `index.html` is
 * inspected. A GET under `/boards/` redirects to the hash route instead, because the build uses
 * relative asset URLs and `/boards/<KEY>` would load `/boards/assets/*` as HTML.
 */
export const spaFallback: express.RequestHandler = (req, res, next) => {
  if (req.method !== "GET") {
    next();
    return;
  }
  if (req.path === "/api" || req.path.startsWith("/api/")) {
    next();
    return;
  }
  if (req.path === "/boards" || req.path.startsWith("/boards/")) {
    res.redirect(302, `/#${req.originalUrl}`);
    return;
  }
  res.set("Cache-Control", "no-cache");
  res.sendFile("index.html", { root: webRoot });
};

/**
 * Anti-clickjacking headers on every response, set as the FIRST middleware so it covers the gate
 * page, the board UI, and the terminal proxy alike. `SAMEORIGIN` / `frame-ancestors 'self'` (not
 * `DENY`/`'none'`) is deliberate: the app frames its OWN same-origin terminal at
 * `/sessions/<id>/terminal/`, so a same-origin allowance must survive while every third-party
 * origin is refused — the relevant threat once Phase 74 makes the app publicly reachable.
 * `nosniff` rides along here rather than on one route: `/sessions/:id/terminal/scrollback` serves
 * raw, pane-derived bytes as a document-loadable same-origin `text/plain` response, and that
 * content is transitively attacker-influenced (anything the agent echoed). Modern browsers do not
 * sniff `text/plain; charset=utf-8` into HTML, so this is hardening rather than a live hole, but a
 * global header costs one line and covers every future byte-serving route too.
 */
const frameGuardHeaders: express.RequestHandler = (_req, res, next) => {
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
};

/**
 * Turn ANY body-parser failure into a clean JSON error so a malformed or oversized request body
 * returns `{ error }` instead of Express's default HTML error page (which leaks a stack). Matches on
 * the body-parser error shape (an `entity.*` `type` string) rather than `SyntaxError` alone, so it
 * also normalizes the `express.urlencoded` failures on the unauthenticated `/__remote/verify` route
 * — e.g. a `PayloadTooLargeError` (`entity.too.large`, 413) from a body over its 1KB limit — which a
 * `SyntaxError`-only guard would fall through to the default handler. Registered after the router so
 * it only catches parse errors that fell through the API.
 */
const jsonBodyErrorHandler: express.ErrorRequestHandler = (
  err,
  _req,
  res,
  next,
) => {
  const shaped = err as {
    type?: unknown;
    status?: unknown;
    statusCode?: unknown;
  };
  if (typeof shaped.type === "string" && shaped.type.startsWith("entity.")) {
    const status =
      typeof shaped.status === "number"
        ? shaped.status
        : typeof shaped.statusCode === "number"
          ? shaped.statusCode
          : 400;
    res.status(status).json({ error: "invalid request body" });
    return;
  }
  next(err);
};

/**
 * Scoped parse-error handler for the `/api` mount, placed between `express.json` and `apiRouter`
 * so it catches a bad body before any route handler runs. Express 5's default handler renders
 * V8's `JSON.parse` error message, and for a body that is valid UTF-8 but not JSON at all, that
 * message quotes the submitted bytes back, so a client that POSTs a bare secret to any `/api`
 * route would have it reflected in the 400 body and in the server's stderr (T-103-03). Scoped to
 * the whole `/api` mount deliberately: every `/api` route shares the one `express.json` parser, so
 * a vault-only handler would leave the identical leak on `/api/cards` and every other route.
 */
export const apiJsonParseErrorHandler: express.ErrorRequestHandler = (
  err,
  _req,
  res,
  next,
) => {
  const shaped = err as { type?: unknown } | undefined;
  if (shaped?.type === "entity.parse.failed") {
    res.status(400).json({ error: "malformed-body" });
    return;
  }
  if (shaped?.type === "entity.too.large") {
    res.status(413).json({ error: "too-large", reason: BODY_TOO_LARGE });
    return;
  }
  next(err);
};

/**
 * The single named target for Node's raw `'upgrade'` event — Express never routes it (WS upgrades
 * are Node-level, not Express-level), so this is the one place a terminal WebSocket handshake can
 * be intercepted. The auth gate now runs FIRST, ahead of the path check: `isRequestAllowed` is the
 * same predicate the hoisted `remoteAuthRouter` uses, so a loopback or valid-session request is
 * unaffected and an unauthenticated non-loopback upgrade is rejected before it ever reaches
 * `terminalProxyUpgrade`/ttyd (T-72-05, T-73-02). Destroys the socket for any path outside
 * `/sessions/*` since that prefix is the only upgrade surface the app currently exposes.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
function handleUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): void {
  if (!isRequestAllowed(req)) {
    rejectUpgrade(socket, "401 Unauthorized");
    return;
  }
  if (!req.url?.startsWith("/sessions/")) {
    rejectUpgrade(socket, "404 Not Found");
    return;
  }
  terminalProxyUpgrade(req, socket, head);
}

let stopLoopProgressReader: (() => void) | undefined;
let stopSupervisorPass: (() => void) | undefined;
let stopCardStatus: (() => void) | undefined;
let stopCardWatchdog: (() => void) | undefined;

/** Check all work that a service exit would interrupt outside card sessions. */
const shutdownProbes = {
  ask: askBusy,
  granola: granolaBusy,
  owned: ownedChildrenBusy,
};

const shutdownTools = {
  loop: () => stopLoopProgressReader?.(),
  supervisor: () => stopSupervisorPass?.(),
  watchdog: () => stopCardWatchdog?.(),
  status: () => stopCardStatus?.(),
  tunnel: disableTunnel,
  children: stopChildren,
  exit: (): void => process.exit(0),
};

/** Stop listeners and revoke the tunnel before ending children for either kind of exit. */
export async function shutdown(
  signal: NodeJS.Signals | "update",
  tools = shutdownTools,
): Promise<void> {
  console.log(`[shutdown] ${signal} received, tearing down remote access`);
  tools.loop();
  tools.supervisor();
  tools.watchdog();
  tools.status();
  tools.tunnel();
  try {
    await tools.children();
  } finally {
    tools.exit();
  }
}

/**
 * Mount the JSON parsers and the API router.
 *
 * @remarks A route with its own body limit gets its parser before the shared 1 MB one, because the
 * first parser that reads a body wins. The question route parses before its token check, so its
 * limit stays near the 256 KiB input cap.
 */
export function mountApi(app: express.Express, router: express.Router): void {
  app.use(serverVersionHeader);
  app.use(remoteAuthRouter);
  app.post(
    ["/api/cards", "/api/cards/draft"],
    express.json({ limit: ATTACHMENT_BODY_LIMIT }),
  );
  app.post(
    ["/api/sessions/:cardId/input", "/api/chats", "/api/chats/:id/input"],
    express.json({ limit: SESSION_INPUT_BODY_LIMIT }),
  );
  app.post("/api/hook/question", express.json({ limit: "300kb" }));
  app.use(
    "/api",
    express.json({ limit: "1mb" }),
    apiJsonParseErrorHandler,
    router,
  );
}

/** Options for {@link main}; `desiredPort` overrides the configured port (the CLI's `--port`). */
export interface MainOptions {
  desiredPort?: number;
}

/**
 * Listen on `desiredPort`, falling back to an OS-assigned free port on EADDRINUSE, and resolve the
 * REAL bound port from `server.address()`. Both the primary and fallback bind loopback only so the
 * port-selection change never widens exposure; using the real socket avoids the TOCTOU race a
 * separate free-port probe would introduce.
 */
function listenWithFallback(
  app: express.Express,
  desiredPort: number,
): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const attempt = (candidate: number, isRetry: boolean): void => {
      const server = app.listen(candidate, "127.0.0.1");
      server.once("listening", () => {
        const addr = server.address();
        resolve({
          server,
          port: typeof addr === "object" && addr ? addr.port : candidate,
        });
      });
      server.once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && !isRetry && candidate !== 0) {
          attempt(0, true);
        } else {
          reject(err);
        }
      });
    };
    attempt(desiredPort, false);
  });
}

/** Use the same work owners and teardown for the update scheduler and normal shutdown. */
export function startServiceUpdates(
  probes = shutdownProbes,
  tools = shutdownTools,
  schedule = startAutoUpdate,
) {
  schedule({
    sessions: listAccountSessions,
    reviews: listReviews,
    active: () =>
      probes.ask() ||
      probes.granola() ||
      probes.owned() ||
      streamsBusy() ||
      cardInputBusy() ||
      reviewActionBusy() ||
      store
        .listCards(ALL_BOARDS)
        .some((card) => store.isStarting(card.id) || cardLocked(card.id)),
    exit: () => shutdown("update", tools),
  });
}

/** Publish the replacement PID before preflight when starting the backend directly. */
export async function main(opts: MainOptions = {}): Promise<{ port: number }> {
  markStarting();
  const preflight = await probePreflight();
  if (preflight.node.ok) {
    console.log(
      `[preflight] Node ${preflight.node.version} (floor ${preflight.node.floor})`,
    );
  } else {
    console.warn(
      `[preflight] Node ${preflight.node.version} is below the supported floor (${preflight.node.floor}), continuing; upgrade Node if you hit issues`,
    );
  }
  if (preflight.storage.ok) {
    console.log(`[preflight] storage OK: ${preflight.storage.path}`);
  } else {
    console.warn(
      `[preflight] storage check FAILED: ${preflight.storage.path} did not open cleanly (continuing; the store recovers on load)`,
    );
  }
  const missing = preflight.binaries.filter((p) => !p.present);
  if (missing.length > 0) {
    console.warn(
      `[preflight] missing tools (sessions needing them fail at use-time): ${missing
        .map(
          (p) =>
            `${p.name} (${p.command ?? p.hint ?? "install and add to PATH"})`,
        )
        .join(", ")}`,
    );
  }
  const config = loadConfig();
  setOrchestrationConfig(config);
  setBoardRepository(store);
  setCredentialResolver("github", resolveGithubToken);
  setGithubReposReader(githubReposReader);
  setMacCalendarReader(readMacEvents);
  setCredentialResolver("calendar", resolveIcalCredential);
  buildRegistry(config);
  loadOrCreateVapidKeys();
  console.log(`[push] VAPID keypair loaded from ${VAPID_KEYS_PATH}`);
  await startPushoverWatch();

  const statusChannel = config.statusChannel ?? "auto";
  await installHookArtifacts(getCrossSessionInbound());
  await installPtyShim();
  const { capable, version } = await checkHooksCapability();
  if (statusChannel === "hooks" && !capable) {
    console.warn(
      `[hooks] statusChannel is "hooks" but ${
        version ? `claude ${version}` : "the claude CLI"
      } lacks hook support. Status routing is disabled: sessions launch ` +
        "without hooks and the watcher never scans, so no card will move " +
        "or flip this run",
    );
  }
  store.setHookTokenReleaser((token, cardId, sessionId) => {
    unregisterHookToken(token);
    reapActivityThrottle(cardId, sessionId);
  });

  await seedPlaybooks();

  await store.load();
  await loadManagedDefault().catch((err) =>
    console.warn(
      "[accounts] managed default not loaded",
      err instanceof Error ? err.message : err,
    ),
  );

  store.setPollInterval(config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
  store.setCleanupDelayDays(
    config.cleanupDelayDays ?? DEFAULT_CLEANUP_DELAY_DAYS,
  );
  store.setArchiveRetentionDays(
    config.archiveRetentionDays ?? DEFAULT_ARCHIVE_RETENTION_DAYS,
  );
  await ensureHyperlinksTerminalFeature();
  await ensureNoAltScreenOverride();
  store.on("activity", onPausedPidsReleased);
  await removeOrchestratorCardsOnUpgrade();
  await reconcileSessions();
  void stopDoneCardsOnUpgrade().catch((err: unknown) => {
    console.warn(
      `[done-stop] upgrade stop rejected unexpectedly: ${(err as Error).message}`,
    );
  });
  if (isPackagedInstall()) {
    await healServicePlist({ repointNode: false }).catch((err: unknown) => {
      console.warn(
        `[service] boot plist self-heal rejected unexpectedly: ${(err as Error).message}`,
      );
    });
  }
  startCleanupScheduler();
  startPendingMoveSweep();
  await sweepStrayTunnels().catch((err: unknown) => {
    console.warn(
      `[cloudflared] boot orphan sweep rejected unexpectedly: ${(err as Error).message}`,
    );
  });

  const editors = await resolveEditors();
  store.setEditors(editors);

  const app = express();
  app.use(frameGuardHeaders);
  mountApi(app, apiRouter);
  app.use("/sessions", terminalProxyRouter);
  app.use("/viewer", viewerPageRouter);

  if (process.env.NODE_ENV === "production") {
    app.use(
      express.static(webRoot, {
        index: false,
        maxAge: "1y",
        immutable: true,
        setHeaders: (res, filePath) => {
          if (NO_CACHE_BASENAMES.has(path.basename(filePath))) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );
    app.use(spaFallback);
  }

  app.use(jsonBodyErrorHandler);
  app.use(httpErrorHandler);

  const desiredPort = opts.desiredPort ?? config.port ?? DEFAULT_PORT;
  const { server, port } = await listenWithFallback(app, desiredPort);
  markBooted();
  startServiceUpdates();
  console.log(
    `[server] Dispatch backend listening on http://127.0.0.1:${port}`,
  );

  server.on("upgrade", handleUpgrade);

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  setHooksRuntime({ capable, port, statusChannel });
  startEnabledPollers();
  startGranolaRound();
  stopCardStatus = startCardStatus({
    readSession: async (ref, claudeSessionId) => {
      const session = store
        .getCard(ref.cardId)
        ?.sessions?.find((s) => s.id === ref.sessionId);
      return session
        ? readListedSession(claudeSessionId, configDirOf(session))
        : null;
    },
    dispatchWorks,
    dialogWaits: (cardId, sessionId) =>
      permissionWaitOf(cardId, sessionId) !== undefined,
  });
  stopCardWatchdog = startCardWatchdog({
    configDirOf: (cardId, sessionId) => {
      const session = store
        .getCard(cardId)
        ?.sessions?.find((s) => s.id === sessionId);
      return configDirOf(session ?? {});
    },
  });
  setPaneStatusSink({
    markerSeen: paneMarkerSeen,
    markerGone: paneMarkerGone,
    outputSeen: paneOutputSeen,
  });
  setPaneSink(async (sample) => {
    publishActiveActivity(
      sample.cardId,
      sample.sessionId,
      store.getCard(sample.cardId)?.activeSessionId,
      readPaneActivity(sample.pane, new Date()),
    );
    try {
      await observePermissionDialog(sample);
    } finally {
      await supervisePane(sample);
    }
  });
  startMarkerWatcher(statusChannel);
  stopLoopProgressReader = startLoopProgressReader();
  stopSupervisorPass = startSupervisorPass();
  store.on("activity", (event: ActivityEvent) => {
    if (event.type !== "session_lost" || event.cardId == null) return;
    void superviseLost(event.cardId).catch((err: unknown) => {
      console.warn(
        `[supervisor] lost session duty failed: ${(err as Error).message}`,
      );
    });
  });
  store.on("activity", (event: ActivityEvent) => {
    if (event.type !== "status_needs_input" || event.cardId == null) return;
    const card = store.getCard(event.cardId);
    if (!card) return;
    void sendPushForCard(card, event.reason ?? undefined).catch(
      (err: unknown) => {
        console.error(
          `[push] fan-out rejected unexpectedly: ${(err as Error).message}`,
        );
      },
    );
  });
  startArtifactDetectionLoop();
  if (config.updateCheck !== false) startUpdateCheckLoop(config);
  onDefaultUsageRefreshed(() => void checkDefaultIdentity());
  startDefaultIdentityWatch();
  await startAccountChain();
  startUsagePollLoop();
  pauseEmitter.on("resumed", (cardId: string) => void probeResume(cardId));
  startMemoryGovernor();
  onItemsResolved((sourceId) => {
    if (sourceId !== "github") return;
    checkLiveReviews().catch((err: unknown) => {
      console.warn(`[pr-review] PR check failed: ${(err as Error).message}`);
    });
  });
  void resumeReviewsAtBoot()
    .catch((err: unknown) => {
      console.warn(`[pr-review] boot settle failed: ${(err as Error).message}`);
    })
    .finally(startPrReviewTick);
  void startChats().catch((err: unknown) => {
    console.warn(`[chats] boot start failed: ${(err as Error).message}`);
  });
  void resumeLostAtBoot().catch((err: unknown) => {
    console.warn(`[supervisor] boot resume failed: ${(err as Error).message}`);
  });
  return { port };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((err: unknown) => {
    if (err instanceof StartupError) {
      process.stderr.write(`\n${err.message}\n`);
    } else {
      process.stderr.write(
        `\nStartup failed: ${(err as Error).stack ?? String(err)}\n`,
      );
    }
    process.exit(1);
  });
}
