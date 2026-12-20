import {
  Terminal,
  type ILinkProvider,
  type ITerminalOptions,
} from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import type { TerminalAppearance } from "../shared/types.js";
import {
  DEFAULT_TERMINAL_APPEARANCE,
  TERMINAL_APPEARANCE_CHANNEL,
  terminalFontStack,
  toTerminalTheme,
  validateTerminalAppearance,
} from "../shared/terminal-appearance.js";
import {
  FONT_FAMILY,
  FONT_SPEC,
  NERD_FONT_WOFF2_BASE64,
} from "../shared/nerd-font-mono.js";
import {
  findMarkdownPaths,
  markdownFilePath,
  viewerUrl,
} from "./lib/md-links.js";

const OUTPUT = 0x30;
const TITLE = 0x31;

const RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_STABILITY_MS = 3000;

const enc = new TextEncoder();
const dec = new TextDecoder();

/**
 * Open a blank tab, null its opener, THEN navigate.
 *
 * @remarks `window.open(url, "_blank")` does not reliably null the opener across browsers, which would
 * let the opened page reach back into this terminal via `window.opener`. Accepts a pending target
 * so a caller can open the tab synchronously inside the click gesture and fill it in after a fetch.
 * A `window.open` issued after the fetch would fall outside the transient user activation and be popup-blocked.
 */
function openDetached(target: string | Promise<string | null>): void {
  const win = window.open();
  if (!win) {
    console.warn("dispatch: cmd+click open blocked");
    return;
  }
  try {
    win.opener = null;
  } catch {}
  if (typeof target === "string") {
    win.location.href = target;
    return;
  }
  void target.then((url) => {
    if (url) win.location.href = url;
    else win.close();
  });
}

/**
 * Modifier-gated link activator shared by both the plain-text (`WebLinksAddon`) and OSC-8
 * (`linkHandler`) code paths: a `file:` URI to a markdown file opens the viewer, anything else
 * opens as-is.
 * @remarks Non-markdown links open only when their scheme is http/https/mailto. Because
 * `linkHandler.allowNonHttpProtocols` is true, xterm hands EVERY OSC-8 URI here, so an agent-echoed
 * `javascript:` OSC-8 link would otherwise execute same-origin on the inherited about:blank origin.
 * @see docs/ARCHITECTURE.md#terminal-ttyd
 */
function activateLink(event: MouseEvent, uri: string): void {
  if (!(event.metaKey || event.ctrlKey)) return;
  const mdPath = markdownFilePath(uri);
  if (mdPath != null) {
    openDetached(viewerUrl(window.location.origin, mdPath));
    return;
  }
  let protocol: string;
  try {
    protocol = new URL(uri).protocol;
  } catch {
    return;
  }
  if (protocol !== "http:" && protocol !== "https:" && protocol !== "mailto:")
    return;
  openDetached(uri);
}

/**
 * Cmd-click on a plain-text `.md` path, which xterm never links on its own.
 *
 * @remarks A relative path is resolved by the server against the session's workspace before the viewer
 * opens.
 */
function activateMarkdownPath(event: MouseEvent, text: string): void {
  if (!(event.metaKey || event.ctrlKey)) return;
  const origin = window.location.origin;
  if (text.startsWith("/")) {
    openDetached(viewerUrl(origin, text));
    return;
  }
  const base = window.location.pathname.replace(/\/$/, "");
  openDetached(
    fetch(`${base}/markdown?path=${encodeURIComponent(text)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { path?: string } | null) =>
        body?.path ? viewerUrl(origin, body.path) : null,
      )
      .catch(() => null),
  );
}

/**
 * Link provider for plain-text markdown paths in a buffer line.
 *
 * @remarks Columns are mapped cell by cell rather than from the translated string's index.
 * A wide glyph such as Claude Code's `⏺` takes two cells but one string position, which would
 * shift every link range after it by one column.
 */
function markdownPathProvider(term: Terminal): ILinkProvider {
  return {
    provideLinks(y, callback) {
      const line = term.buffer.active.getLine(y - 1);
      if (!line) {
        callback(undefined);
        return;
      }
      let text = "";
      const cols: number[] = [];
      for (let x = 0; x < line.length; x++) {
        const cell = line.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || " ";
        for (let i = 0; i < chars.length; i++) cols.push(x);
        text += chars;
      }
      callback(
        findMarkdownPaths(text).map(({ text: path, index }) => ({
          text: path,
          range: {
            start: { x: cols[index] + 1, y },
            end: { x: cols[index + path.length - 1] + 1, y },
          },
          activate: activateMarkdownPath,
        })),
      );
    },
  };
}

/**
 * Derives the ttyd WebSocket URL from the page's own path.
 *
 * @remarks The same bundle is served unmodified under every card's dynamic `/sessions/:id/terminal/`
 * prefix. The client never learns `:id` from anywhere but `window.location`. Chooses `wss:` when the page
 * is `https:` so the tunnel case keeps working.
 */
function deriveWebSocketUrl(): string {
  const base = window.location.pathname.replace(/\/$/, "");
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${window.location.host}${base}/ws`;
}

/**
 * Sends the raw ttyd wire-protocol handshake.
 *
 * @remarks A single binary frame of bare UTF-8 JSON with NO opcode byte, sent before any other message.
 * Prefixing it with an opcode or delaying it past other setup desyncs ttyd's init parser.
 */
function sendHandshake(ws: WebSocket, term: Terminal): void {
  ws.send(
    enc.encode(
      JSON.stringify({ AuthToken: "", columns: term.cols, rows: term.rows }),
    ),
  );
}

async function fetchAppearance(): Promise<TerminalAppearance> {
  try {
    const res = await fetch("/api/config/terminal");
    if (!res.ok) return DEFAULT_TERMINAL_APPEARANCE;
    const result = validateTerminalAppearance(await res.json());
    return result.ok ? result.value : DEFAULT_TERMINAL_APPEARANCE;
  } catch {
    return DEFAULT_TERMINAL_APPEARANCE;
  }
}

function applyAppearance(appearance: TerminalAppearance): ITerminalOptions {
  const theme = toTerminalTheme(appearance);
  document.body.style.background = appearance.background;
  return {
    theme: theme.theme,
    fontFamily: terminalFontStack(appearance.fontFamily),
    fontWeight: theme.fontWeight,
    cursorStyle: theme.cursorStyle,
    cursorBlink: theme.cursorBlink,
  };
}

/**
 * Restyle the running terminal whenever Settings ▸ Terminal saves.
 *
 * @remarks The zoom controller multiplies from `baseFontSize`, so the new size becomes the base and the current zoom is re-applied on top.
 */
function watchAppearance(term: Terminal, fit: FitAddon): void {
  if (typeof BroadcastChannel === "undefined") return;
  new BroadcastChannel(TERMINAL_APPEARANCE_CHANNEL).onmessage = (event) => {
    const result = validateTerminalAppearance(event.data);
    if (!result.ok) return;
    Object.assign(term.options, applyAppearance(result.value));
    baseFontSize = result.value.fontSize;
    term.options.fontSize = Math.max(
      ZOOM.minFontPx,
      baseFontSize * currentZoom,
    );
    fit.fit();
  };
}

/**
 * Self-hosts the bundled Nerd Font via a data-URI `@font-face`.
 *
 * @remarks The DOM renderer shapes `font-feature-settings` natively, so no WebGL addon is needed. The font is self-hosted from a data URI so it loads with the rest of the bundle instead of racing a separate fetch.
 */
function injectFontFace(): void {
  const style = document.createElement("style");
  style.textContent = `
    @font-face {
      font-family: "${FONT_FAMILY}";
      src: url(data:font/woff2;charset=utf-8;base64,${NERD_FONT_WOFF2_BASE64}) format("woff2");
      font-weight: 400;
      font-style: normal;
      font-display: block;
    }
    .xterm {
      font-feature-settings: "ss01" 1, "calt" 1, "liga" 1;
    }
  `;
  document.head.appendChild(style);
}

let baseFontSize = DEFAULT_TERMINAL_APPEARANCE.fontSize;

let currentZoom = 1;

/**
 * Builds the terminal instance and the reverse-tabnabbing-safe link handlers, wired to BOTH
 * `WebLinksAddon` (plain-text URLs) and `linkHandler` (OSC-8, the code path real Claude Code `⏺`
 * output uses and `WebLinksAddon` never fires for) so cmd-click parity holds for either link
 * source, plus a third provider that links plain-text `.md` paths (result lines, prose), which
 * neither of the first two ever match.
 * @remarks Wheel smoothing is deliberately not xterm's: `smoothScrollDuration` is left at its
 * default of 0 and `attachWheelScroll` eases fine-pointer wheel input itself (see its remarks for
 * why). `zoom` is folded into `fontSize` here, before `term.open()`, so
 * the first WS handshake already carries the zoomed column count — no wrong-size first paint, no
 * redundant RESIZE, no reliance on microtask ordering against `ws.onopen`.
 * @remarks TERM-03: `html, body { -webkit-text-size-adjust: 100% }` (declared in `terminal.html`)
 * pins iOS text inflation. Without it, `charWidth` stops tracking `fontSize` after the OS-level page
 * inflates text, and the entire zoom / effective-column-width feature's math (`baseFontSize * zoom`,
 * `fit.fit()`'s cell measurement) goes invalid.
 * @remarks `linkHandler.allowNonHttpProtocols` must be true: xterm's own OscLinkProvider silently
 * excludes any OSC-8 link whose protocol is not http or https unless this is set, so `file:` links
 * (the only scheme Claude Code ever emits, 112-RESEARCH.md) would never reach `activateLink` at
 * all without it.
 * @see docs/ARCHITECTURE.md#terminal-ttyd
 */
function createTerminal(
  appearance: TerminalAppearance,
  zoom: number,
): {
  term: Terminal;
  fit: FitAddon;
} {
  baseFontSize = appearance.fontSize;
  const term = new Terminal({
    allowProposedApi: true,
    scrollback: 10000,
    fontSize: Math.max(ZOOM.minFontPx, baseFontSize * zoom),
    ...applyAppearance(appearance),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon(activateLink));
  term.registerLinkProvider(markdownPathProvider(term));
  term.options.linkHandler = {
    activate: activateLink,
    allowNonHttpProtocols: true,
  };
  return { term, fit };
}

/** Bounds font-readiness against a fixed timeout so the terminal always opens even if the woff2 never loads. */
async function fontsReady(): Promise<void> {
  if (!document.fonts?.load) return;
  await Promise.race([
    document.fonts.load(FONT_SPEC).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
}

/**
 * A raw LF is sent once, on `keydown`, and BOTH `keydown` and the following `keypress` for the
 * same keystroke are swallowed (`return false`) — xterm's own keypress path independently emits
 * the Enter key's CR immediately after,
 * which would submit the message instead of inserting a newline if keypress were left unswallowed
 * (RESEARCH.md Pitfall 6). `isComposing`/`keyup` always pass through untouched for IME safety.
 * @see docs/ARCHITECTURE.md#terminal-ttyd
 */
function attachShiftEnterHandler(
  term: Terminal,
  ws: () => WebSocket | null,
): void {
  term.attachCustomKeyEventHandler((event) => {
    if (event.isComposing || event.type === "keyup") return true;
    if (
      event.key === "Enter" &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      const socket = ws();
      if (event.type === "keydown" && socket?.readyState === WebSocket.OPEN) {
        socket.send(enc.encode("0" + "\n"));
      }
      return false;
    }
    return true;
  });
}

const SEED_FETCH_TIMEOUT_MS = 5000;

/** Write the pane's tmux history into the terminal before the live stream starts. See docs/adr/terminal-scrollback.md. */
async function seedScrollback(term: Terminal): Promise<void> {
  try {
    const base = window.location.pathname.replace(/\/$/, "");
    const res = await fetch(`${base}/scrollback`, {
      signal: AbortSignal.timeout(SEED_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return;
    const text = await res.text();
    if (text.trim().length === 0) return;
    await new Promise<void>((done) => {
      term.write(
        text.replace(/\n/g, "\r\n") + "\r\n".repeat(term.rows) + "\x1b[0m",
        done,
      );
    });
  } catch {
    return;
  }
}

/** Owns one WebSocket's full lifecycle. See docs/adr/terminal-connection.md. */
function connect(term: Terminal): void {
  let attempts = 0;
  let socket: WebSocket | null = null;

  term.onData((data) => {
    if (socket?.readyState === WebSocket.OPEN) {
      outstandingReports += 1;
      socket.send(enc.encode("0" + data));
    }
  });
  term.onResize(({ cols, rows }) => {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(enc.encode("1" + JSON.stringify({ columns: cols, rows })));
    }
  });

  const open = () => {
    const ws = new WebSocket(deriveWebSocketUrl(), ["tty"]);
    ws.binaryType = "arraybuffer";
    socket = ws;
    let stableTimer: ReturnType<typeof setTimeout> | undefined;

    ws.onopen = () => {
      sendHandshake(ws, term);
      stableTimer = setTimeout(() => {
        attempts = 0;
      }, RECONNECT_STABILITY_MS);
    };

    ws.onmessage = (event) => {
      const buf = event.data as ArrayBuffer;
      const bytes = new Uint8Array(buf);
      const op = bytes[0];
      const payload = buf.slice(1);
      if (op === OUTPUT) {
        outstandingReports = 0;
        term.write(new Uint8Array(payload));
      } else if (op === TITLE) document.title = dec.decode(payload);
    };

    ws.onclose = () => {
      if (stableTimer !== undefined) clearTimeout(stableTimer);
      if (attempts >= MAX_RECONNECT_ATTEMPTS) return;
      attempts += 1;
      setTimeout(open, RECONNECT_DELAY_MS * attempts);
    };
  };

  void seedScrollback(term).then(open);
  attachShiftEnterHandler(term, () => socket);
}

/** Mounts the terminal into the DOM and keeps it fit to its container. See docs/adr/terminal-connection.md. */
function mountTerminal(
  term: Terminal,
  mount: HTMLElement,
  fit: FitAddon,
): void {
  term.open(mount);
  fit.fit();
  let pendingFrame: number | undefined;
  new ResizeObserver(() => {
    if (pendingFrame !== undefined) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = undefined;
      fit.fit();
    });
  }).observe(mount);
}

let outstandingReports = 0;

const KINETIC = {
  slopPx: 8,
  friction: 0.95,
  minVelocity: 0.02,
  maxTicksPerDrain: 8,
  velocityEma: 0.7,
  reportLinesPerTick: 1,
  viewportLinesPerTick: 1,
  maxMomentumMs: 1200,
  releaseWindowMs: 100,
  fallbackRowPx: 17,
} as const;

/**
 * Scroll mode for the current gesture, keyed on the wheel's DESTINATION rather than the active
 * buffer: an app can enable `DECSET 1000/1002` mouse reporting without ever switching to the
 * alternate screen, and once reporting is on a dispatched wheel is consumed as a mouse report
 * regardless of which buffer is showing. `"none"` means a dispatched wheel would be re-encoded by
 * xterm as cursor keys and typed straight into Claude's prompt — engaging there is strictly worse
 * than not scrolling at all.
 * @remarks `"x10"` is treated exactly like `"none"`: the X10 protocol's event mask is `DOWN` only
 * (`CoreMouseService`'s X10 entry additionally rejects the wheel button outright), so xterm never
 * installs its wheel listener and the always-on handler's `if (requestedEvents.wheel)` short-circuit
 * does not fire — a dispatched tick reaches the cursor-key fallback and is typed into the prompt,
 * which is exactly the failure this gate exists to prevent.
 * @remarks TERM-03: one synthetic tick equals one mouse report. A live `claude` REPL pane carries
 * `alternate_on=1` and `mouse_any_flag=1`, so tmux's default root `WheelUpPane` `if-shell` takes its
 * `send-keys -M` branch and forwards the report to the pane app; Claude Code then scrolls exactly
 * one line per report (measured), which is why the kinetic accumulator scales by
 * `rowHeightPx * KINETIC.reportLinesPerTick`, now `1` — one report per one row of finger travel.
 * tmux's `send-keys -X -N 5` copy-mode path is never reached in this workload
 * (`history_size=0` proves copy-mode has nothing to show); calibrating to it is what produced the
 * v2.7 5x under-scroll.
 * @see docs/ARCHITECTURE.md#terminal-ttyd
 */
function scrollMode(term: Terminal): "report" | "viewport" | "none" {
  const tracking = term.modes.mouseTrackingMode;
  if (tracking !== "none" && tracking !== "x10") return "report";
  return term.buffer.active.type === "alternate" ? "none" : "viewport";
}

function rowHeightPx(term: Terminal): number {
  const el = term.element;
  return el && term.rows > 0
    ? el.clientHeight / term.rows
    : KINETIC.fallbackRowPx;
}

const WHEEL_EASE = 0.5;

/** Owns pixel-mode wheel input in the normal buffer. See docs/adr/terminal-wheel.md. */
function attachWheelScroll(term: Terminal): void {
  let pending = 0;
  let frame: number | undefined;

  const drain = (): void => {
    frame = undefined;
    if (scrollMode(term) !== "viewport") {
      pending = 0;
      return;
    }
    const rowH = rowHeightPx(term);
    const rows = Math.round(pending / rowH);
    if (rows === 0) return;
    const step = Math.sign(rows) * Math.ceil(Math.abs(rows) * WHEEL_EASE);
    term.scrollLines(step);
    pending -= step * rowH;
    frame = requestAnimationFrame(drain);
  };

  term.attachCustomWheelEventHandler((e) => {
    if (
      e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
      e.deltaY === 0 ||
      e.shiftKey ||
      scrollMode(term) !== "viewport"
    ) {
      return true;
    }
    const buf = term.buffer.active;
    const rowH = rowHeightPx(term);
    const delta =
      e.deltaY * (e.altKey ? (term.options.fastScrollSensitivity ?? 5) : 1);
    pending = Math.max(
      -buf.viewportY * rowH,
      Math.min((buf.baseY - buf.viewportY) * rowH, pending + delta),
    );
    if (pending !== 0) e.preventDefault();
    if (frame === undefined) frame = requestAnimationFrame(drain);
    return false;
  });
}

/**
 * Dispatches one discrete wheel tick.
 *
 * @remarks `deltaMode: 1` (`DOM_DELTA_LINE`) deliberately bypasses xterm's internal `_wheelPartialScroll`
 * pixel accumulator so each dispatch produces exactly one mouse report (or exactly one viewport row). The
 * kinetic loop owns the sub-tick accumulation itself, never xterm.
 */
function emitTick(term: Terminal, dir: 1 | -1, x: number, y: number): void {
  term.element?.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: dir,
      deltaMode: 1,
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    }),
  );
}

/** Attaches the coarse-pointer-only kinetic scroller. See docs/adr/terminal-wheel.md. */
function attachKineticScroll(term: Terminal): void {
  let tracking = false;
  let engaged = false;
  let accum = 0;
  let velocity = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let lastT = 0;
  let momentumFrame: number | undefined;
  let pendingDy = 0;
  let dragFrame: number | undefined;

  const drain = (
    tickMode: "report" | "viewport",
    px: number,
    x: number,
    y: number,
  ): void => {
    accum += px;
    const perTick =
      rowHeightPx(term) *
      (tickMode === "report"
        ? KINETIC.reportLinesPerTick
        : KINETIC.viewportLinesPerTick);
    const effectiveCap =
      outstandingReports >= KINETIC.maxTicksPerDrain
        ? 1
        : KINETIC.maxTicksPerDrain;
    let emitted = 0;
    while (Math.abs(accum) >= perTick && emitted < effectiveCap) {
      const dir = accum > 0 ? 1 : -1;
      emitTick(term, dir, x, y);
      accum -= dir * perTick;
      emitted += 1;
    }
  };

  const engageGesture = (): void => {
    if (engaged) return;
    engaged = true;
  };

  const settleGesture = (): void => {
    if (!engaged) return;
    engaged = false;
  };

  const cancelMomentum = (): void => {
    if (momentumFrame !== undefined) {
      cancelAnimationFrame(momentumFrame);
      momentumFrame = undefined;
    }
    outstandingReports = 0;
    settleGesture();
  };

  const runMomentum = (): void => {
    let startTime: number | undefined;
    let lastFrameT = 0;
    const step = (now: number): void => {
      if (startTime === undefined) {
        startTime = now;
        lastFrameT = now;
      }
      const frameMode = scrollMode(term);
      if (frameMode === "none" || now - startTime > KINETIC.maxMomentumMs) {
        momentumFrame = undefined;
        settleGesture();
        return;
      }
      const frameMs = now - lastFrameT;
      lastFrameT = now;
      drain(frameMode, velocity * frameMs, lastX, lastY);
      velocity *= KINETIC.friction;
      if (Math.abs(velocity) < KINETIC.minVelocity) {
        momentumFrame = undefined;
        settleGesture();
        return;
      }
      momentumFrame = requestAnimationFrame(step);
    };
    momentumFrame = requestAnimationFrame(step);
  };

  const cancelDragFrame = (): void => {
    if (dragFrame !== undefined) {
      cancelAnimationFrame(dragFrame);
      dragFrame = undefined;
    }
  };

  const flushDrag = (): void => {
    dragFrame = undefined;
    if (pendingDy === 0) return;
    const dy = pendingDy;
    pendingDy = 0;
    const mode = scrollMode(term);
    if (mode === "none") return;
    drain(mode, dy, lastX, lastY);
  };

  document.addEventListener(
    "touchstart",
    (e) => {
      cancelMomentum();
      cancelDragFrame();
      pendingDy = 0;
      outstandingReports = 0;
      if ((e.target as Element)?.closest?.(".dsp-zoom-chip")) {
        tracking = false;
        return;
      }
      if (e.touches.length !== 1) {
        tracking = false;
        engaged = false;
        accum = 0;
        velocity = 0;
        return;
      }
      if (!(e.target as Element)?.closest?.("#terminal, .xterm")) {
        tracking = false;
        return;
      }
      if (scrollMode(term) === "none") {
        tracking = false;
        return;
      }
      tracking = true;
      engaged = false;
      accum = 0;
      velocity = 0;
      startY = e.touches[0].clientY;
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
      lastT = e.timeStamp;
      e.stopPropagation();
    },
    { capture: true, passive: true },
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (!tracking || e.touches.length !== 1) return;
      const mode = scrollMode(term);
      if (mode === "none") {
        tracking = false;
        settleGesture();
        cancelDragFrame();
        pendingDy = 0;
        return;
      }
      const t = e.touches[0];
      if (!engaged) {
        if (Math.abs(t.clientY - startY) < KINETIC.slopPx) return;
        engageGesture();
      }
      e.preventDefault();
      e.stopPropagation();
      const dy = lastY - t.clientY;
      const dt = Math.max(1, e.timeStamp - lastT);
      velocity =
        KINETIC.velocityEma * (dy / dt) + (1 - KINETIC.velocityEma) * velocity;
      lastX = t.clientX;
      lastY = t.clientY;
      lastT = e.timeStamp;
      pendingDy += dy;
      if (dragFrame === undefined) {
        dragFrame = requestAnimationFrame(flushDrag);
      }
    },
    { capture: true, passive: false },
  );

  const onTouchEnd = (e: TouchEvent): void => {
    if (!tracking) return;
    tracking = false;
    cancelDragFrame();
    flushDrag();
    if (e.timeStamp - lastT > KINETIC.releaseWindowMs) velocity = 0;
    if (engaged && Math.abs(velocity) > KINETIC.minVelocity) {
      runMomentum();
    } else {
      outstandingReports = 0;
      settleGesture();
    }
  };

  document.addEventListener("touchend", onTouchEnd, {
    capture: true,
    passive: true,
  });
  document.addEventListener("touchcancel", onTouchEnd, {
    capture: true,
    passive: true,
  });
}

const ZOOM = {
  steps: [0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4],
  minFontPx: 6,
  commitFloorMs: 120,
  chipHideMs: 2000,
} as const;

const ZOOM_KEY = "dsp.terminal.zoom";

/**
 * Reads the persisted zoom level. A missing, non-numeric, non-finite, or non-positive value falls back to `1`.
 *
 * @remarks Any other value is clamped by snapping to the nearest `ZOOM.steps` entry, so a corrupted
 * or hostile stored value can never escape the 60%-140% band. Clamping is preferred
 * over resetting because it keeps the terminal at the closest sane size rather than silently discarding
 * the user's persisted preference. Without `allow-same-origin` on the iframe, `localStorage` access
 * throws `SecurityError` rather than returning `null`, which would take the whole terminal page down.
 */
function readZoom(): number {
  try {
    const raw = Number(localStorage.getItem(ZOOM_KEY));
    if (!Number.isFinite(raw) || raw <= 0) return 1;
    return ZOOM.steps.reduce((closest, step) =>
      Math.abs(step - raw) < Math.abs(closest - raw) ? step : closest,
    );
  } catch {
    return 1;
  }
}

function writeZoom(z: number): void {
  try {
    localStorage.setItem(ZOOM_KEY, String(z));
  } catch {}
}

const chip = document.querySelector<HTMLElement>(".dsp-zoom-chip");

/** Writes the current zoom percentage into the chip's own label. See docs/adr/terminal-zoom.md. */
function renderChipLevel(z: number): void {
  const label = chip?.querySelector(".dsp-zoom-chip__level");
  if (label) label.textContent = `${Math.round(z * 100)}%`;
}

/** Attaches the coarse-pointer-only zoom controller. See docs/adr/terminal-zoom.md. */
function attachZoomControl(term: Terminal, fit: FitAddon): void {
  let startDist = 0;
  let startZoom = currentZoom;
  let requestedZoom = currentZoom;
  let pendingRaw: number | null = null;
  let frameQueued = false;
  let trailingTimer: ReturnType<typeof setTimeout> | undefined;
  let lastCommitAt = -Infinity;
  let chipHideTimer: ReturnType<typeof setTimeout> | undefined;

  const showChip = (): void => {
    if (!chip) return;
    chip.setAttribute("data-visible", "true");
    if (chipHideTimer !== undefined) clearTimeout(chipHideTimer);
    chipHideTimer = setTimeout(() => {
      chip.removeAttribute("data-visible");
    }, ZOOM.chipHideMs);
  };

  const commitZoom = (raw: number): boolean => {
    const step = ZOOM.steps.reduce((closest, s) =>
      Math.abs(s - raw) < Math.abs(closest - raw) ? s : closest,
    );
    if (step === currentZoom) return false;
    term.options.fontSize = Math.max(ZOOM.minFontPx, baseFontSize * step);
    fit.fit();
    currentZoom = step;
    writeZoom(step);
    renderChipLevel(step);
    showChip();
    return true;
  };

  const flushPending = (): void => {
    frameQueued = false;
    if (trailingTimer !== undefined) {
      clearTimeout(trailingTimer);
      trailingTimer = undefined;
    }
    if (pendingRaw === null) return;
    const raw = pendingRaw;
    pendingRaw = null;
    if (commitZoom(raw)) lastCommitAt = performance.now();
  };

  const requestZoom = (raw: number): void => {
    requestedZoom = raw;
    pendingRaw = raw;
    if (trailingTimer !== undefined) clearTimeout(trailingTimer);
    trailingTimer = setTimeout(flushPending, ZOOM.commitFloorMs);
    if (performance.now() - lastCommitAt < ZOOM.commitFloorMs) return;
    if (frameQueued) return;
    frameQueued = true;
    requestAnimationFrame(flushPending);
  };

  document.addEventListener(
    "touchstart",
    (e) => {
      if (!(e.target as Element)?.closest?.("#terminal, .xterm")) return;
      showChip();
      if (e.touches.length === 2) {
        const [a, b] = [e.touches[0], e.touches[1]];
        startDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        startZoom = currentZoom;
      } else {
        startDist = 0;
      }
    },
    { capture: true, passive: true },
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length !== 2 || startDist === 0) return;
      const [a, b] = [e.touches[0], e.touches[1]];
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      e.preventDefault();
      e.stopPropagation();
      requestZoom(startZoom * (dist / startDist));
    },
    { capture: true, passive: false },
  );

  const onPinchEnd = (): void => {
    if (startDist === 0) return;
    startDist = 0;
    flushPending();
  };
  document.addEventListener("touchend", onPinchEnd, {
    capture: true,
    passive: true,
  });
  document.addEventListener("touchcancel", onPinchEnd, {
    capture: true,
    passive: true,
  });

  for (const type of ["gesturestart", "gesturechange", "gestureend"]) {
    document.addEventListener(type, (e) => e.preventDefault(), {
      passive: false,
    });
  }

  if (!chip) return;
  chip.removeAttribute("hidden");
  renderChipLevel(currentZoom);

  chip.addEventListener("pointerdown", (e) => {
    const dir = (e.target as HTMLElement)
      .closest("[data-zoom]")
      ?.getAttribute("data-zoom");
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const index = (ZOOM.steps as readonly number[]).indexOf(requestedZoom);
    const nextIndex = Math.min(
      ZOOM.steps.length - 1,
      Math.max(0, (index === -1 ? 4 : index) + (dir === "in" ? 1 : -1)),
    );
    requestZoom(ZOOM.steps[nextIndex]);
    showChip();
  });

  const onChipTouchStart = (e: TouchEvent): void => {
    e.preventDefault();
    e.stopPropagation();
  };
  chip.addEventListener("touchstart", onChipTouchStart, { passive: false });
}

const COPY_ON_SELECT_SETTLE_MS = 150;

/**
 * Copies the native selection to the clipboard once it settles, long enough to fold one drag's stream of changes into a single clipboard write.
 *
 * @remarks Dispatch pins the mouse to xterm.js, which also puts Claude Code's own drag-to-copy out of reach.
 * A plain click clears the selection and is skipped, so it never clobbers the clipboard.
 * The Clipboard API exists only in a secure context (localhost or https), so a plain-http LAN viewer keeps Cmd+C.
 */
function attachCopyOnSelect(term: Terminal): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  term.onSelectionChange(() => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      const text = term.getSelection();
      if (text.length === 0) return;
      try {
        void navigator.clipboard.writeText(text).catch(() => {});
      } catch {}
    }, COPY_ON_SELECT_SETTLE_MS);
  });
}

async function main(): Promise<void> {
  const mount = document.getElementById("terminal");
  if (!mount) return;
  const appearance = await fetchAppearance();
  injectFontFace();
  const zoom = readZoom();
  currentZoom = zoom;
  const { term, fit } = createTerminal(appearance, zoom);
  await fontsReady();
  mountTerminal(term, mount, fit);
  watchAppearance(term, fit);
  attachWheelScroll(term);
  attachCopyOnSelect(term);
  if (window.matchMedia("(pointer: coarse)").matches) {
    attachKineticScroll(term);
    attachZoomControl(term, fit);
  }
  connect(term);
}

void main();
