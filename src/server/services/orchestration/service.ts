import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import writeFileAtomic from "write-file-atomic";
import { run } from "../../shared/exec/index.js";
import {
  CONFIG_PATH,
  SERVICE_ERR_LOG_PATH,
  SERVICE_LABEL,
  SERVICE_LOG_PATH,
  SERVICE_PLIST_PATH,
} from "../../shared/config/index.js";
import { detectInstallMode } from "./update.js";

const DEFAULT_PORT = 4700;

const LAUNCHCTL_TIMEOUT_MS = 5000;

/** Resolve the absolute path to the running copy's built `cli.js`. See docs/adr/install-location.md. */
export function resolveCliEntry(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    try {
      const pkg = JSON.parse(
        readFileSync(join(dir, "package.json"), "utf8"),
      ) as { name?: string };
      if (pkg.name) return join(dir, "dist", "server", "bootstrap", "cli.js");
    } catch {}
    dir = dirname(dir);
  }
  return join(dir, "dist", "server", "bootstrap", "cli.js");
}

/** Escape the five XML-significant characters so any interpolated value is well-formed plist body. */
function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Decode the same five XML entities {@link xmlEscape} applies, in the mirror order.
 *
 * @remarks `&amp;` decodes LAST. Decoding it first would turn an original literal `&lt;` (already
 * escaped once to `&amp;lt;`) back into `&lt;` and then, on the next pass, into `<`, corrupting
 * text that was never meant to become a tag.
 */
function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Extract the ordered `ProgramArguments` string values from a rendered plist.
 * @remarks This file's plist schema is generated exclusively by {@link buildPlist}, so a narrow
 * scan of its own known shape is enough. Returns an empty array when the key or its `<array>`
 * block is missing, which {@link healServicePlist} treats as unconditionally stale.
 */
function extractProgramArguments(xml: string): string[] {
  const keyIndex = xml.indexOf("<key>ProgramArguments</key>");
  if (keyIndex === -1) return [];
  const arrayStart = xml.indexOf("<array>", keyIndex);
  const arrayEnd = xml.indexOf("</array>", arrayStart);
  if (arrayStart === -1 || arrayEnd === -1) return [];
  const block = xml.slice(arrayStart, arrayEnd);
  const values: string[] = [];
  const stringRe = /<string>([\s\S]*?)<\/string>/g;
  let match: RegExpExecArray | null;
  while ((match = stringRe.exec(block)) !== null) {
    values.push(decodeXmlEntities(match[1]));
  }
  return values;
}

/**
 * Extract the `EnvironmentVariables.PATH` value from a rendered plist, undefined when absent.
 * @remarks {@link buildPlist} is the only writer of this file, and `PATH` is its only
 * `EnvironmentVariables` key.
 */
function extractEnvironmentPath(xml: string): string | undefined {
  const match = /<key>PATH<\/key>\s*<string>([\s\S]*?)<\/string>/.exec(xml);
  return match ? decodeXmlEntities(match[1]) : undefined;
}

/** Render the launchd plist XML. See docs/adr/service-reload.md. */
export function buildPlist(opts: {
  cliEntry: string;
  nodePath: string;
  path: string;
  port?: number;
}): string {
  const args = [
    opts.nodePath,
    opts.cliEntry,
    "--no-open",
    ...(opts.port !== undefined ? ["--port", String(opts.port)] : []),
  ];
  const programArguments = args
    .map((a) => `    <string>${xmlEscape(a)}</string>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(SERVICE_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
${programArguments}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xmlEscape(opts.path)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xmlEscape(SERVICE_LOG_PATH)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(SERVICE_ERR_LOG_PATH)}</string>
</dict>
</plist>
`;
}

/** Bootout then bootstrap the agent. See docs/adr/service-reload.md. */
async function reloadService(): Promise<boolean> {
  const uid = process.getuid?.();
  const target = `gui/${uid}/${SERVICE_LABEL}`;
  const launchctl = (args: string[]) =>
    run("launchctl", args, { timeout: LAUNCHCTL_TIMEOUT_MS });
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const isLoaded = async (): Promise<boolean> => {
    try {
      await launchctl(["print", target]);
      return true;
    } catch {
      return false;
    }
  };
  const describe = (err: unknown): string => {
    const e = err as (Error & { stderr?: string }) | undefined;
    return e?.stderr?.trim() || e?.message || "launchctl reported no error";
  };
  const fail = (detail: string, hint: string): false => {
    process.stderr.write(
      `  Failed to load the service: ${detail}\n  ${hint}\n`,
    );
    return false;
  };

  let bootoutError: unknown;
  try {
    await launchctl(["bootout", target]);
  } catch (err) {
    bootoutError = err;
  }
  let unloaded = false;
  for (const delayMs of [0, 200, 400, 800]) {
    if (delayMs > 0) await sleep(delayMs);
    if (!(await isLoaded())) {
      unloaded = true;
      break;
    }
  }
  if (!unloaded) {
    process.stderr.write(
      `  [service] ${target} did not unload within 1.4s ` +
        `(${bootoutError === undefined ? "bootout exited 0" : describe(bootoutError)}); ` +
        `attempting bootstrap anyway\n`,
    );
  }

  let lastError: unknown;
  for (const delayMs of [0, 400, 1200]) {
    if (delayMs > 0) await sleep(delayMs);
    let bootstrapped = true;
    try {
      await launchctl(["bootstrap", `gui/${uid}`, SERVICE_PLIST_PATH]);
    } catch (err) {
      lastError = err;
      bootstrapped = false;
    }
    if ((unloaded || bootstrapped) && (await isLoaded())) return true;
  }
  if (!unloaded && (await isLoaded())) {
    return fail(
      `${target} is still loaded with its previous arguments, the reload did not take effect`,
      "The agent is still running, retry: dispatch service restart",
    );
  }
  return fail(
    lastError === undefined
      ? `bootstrap returned 0 but launchd reports ${target} absent`
      : describe(lastError),
    "The agent may be unloaded, recover with: dispatch service install",
  );
}

/** Compare the on-disk plist's `ProgramArguments`. See docs/adr/service-reload.md. */
export async function healServicePlist(
  opts: { repointNode?: boolean } = {},
): Promise<"not-installed" | "unchanged" | "unrepairable" | "rewritten"> {
  if (!existsSync(SERVICE_PLIST_PATH)) return "not-installed";
  if (detectInstallMode() === "npx") return "unchanged";

  let xml = "";
  try {
    xml = readFileSync(SERVICE_PLIST_PATH, "utf8");
  } catch {}
  const current = extractProgramArguments(xml);

  const cliEntry = resolveCliEntry();
  const nodePath = process.execPath;
  if (current[0] === nodePath && current[1] === cliEntry) return "unchanged";
  if (
    current.length > 0 &&
    current[0] !== nodePath &&
    opts.repointNode === false
  ) {
    process.stdout.write(
      `  [service] plist node (${current[0]}) differs from this process (${nodePath}); ` +
        `boot heal left it alone. To repoint: dispatch service restart\n`,
    );
    return "unchanged";
  }
  if (!existsSync(cliEntry)) {
    process.stderr.write(
      `  [service] plist is stale but the resolved entry does not exist (${cliEntry}); ` +
        `not rewriting. Re-run: dispatch service install\n`,
    );
    return "unrepairable";
  }

  let port: number | undefined;
  const portFlagIndex = current.indexOf("--port");
  if (portFlagIndex !== -1 && current[portFlagIndex + 1] !== undefined) {
    const parsed = Number(current[portFlagIndex + 1]);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535)
      port = parsed;
  }

  const path = extractEnvironmentPath(xml) || process.env.PATH || "";
  await writeFileAtomic(
    SERVICE_PLIST_PATH,
    buildPlist({ cliEntry, nodePath, path, port }),
  );
  process.stdout.write(
    `  [service] plist ProgramArguments were stale, rewrote ${SERVICE_PLIST_PATH}\n`,
  );
  return "rewritten";
}

function readConfiguredPort(): number | null {
  try {
    const raw = readFileSync(CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw) as { port?: unknown };
    return typeof parsed.port === "number" ? parsed.port : null;
  } catch {
    return null;
  }
}

/**
 * Probe whether something is already listening on loopback:`port`, so `installService` can warn (never block) about a conflict.
 *
 * @remarks A short timeout keeps this from ever hanging the install command.
 */
function probePortInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port, timeout: 300 });
    const settle = (inUse: boolean) => {
      socket.destroy();
      resolve(inUse);
    };
    socket.once("connect", () => settle(true));
    socket.once("timeout", () => settle(false));
    socket.once("error", () => settle(false));
  });
}

/** Install (or reinstall) the `dispatch` LaunchAgent. See docs/adr/service-reload.md. */
export async function installService(opts: {
  port?: number;
  print?: boolean;
}): Promise<number> {
  const cliEntry = resolveCliEntry();
  const nodePath = process.execPath;
  const path = process.env.PATH ?? "";

  if (opts.print) {
    process.stdout.write(
      buildPlist({ cliEntry, nodePath, path, port: opts.port }),
    );
    return 0;
  }

  if (process.platform !== "darwin") {
    process.stdout.write(
      "  dispatch service is macOS only (launchd LaunchAgents).\n",
    );
    return 1;
  }

  const installMode = detectInstallMode();
  if (installMode === "npx") {
    process.stdout.write(
      "  dispatch service needs a persistent install. Run:\n" +
        "    npm i -g @theyashgupta/dispatch@latest\n" +
        "  then re-run: dispatch service install\n",
    );
    return 1;
  }

  const port = opts.port ?? readConfiguredPort() ?? DEFAULT_PORT;
  if (await probePortInUse(port)) {
    process.stdout.write(
      `  WARNING: something is already listening on 127.0.0.1:${port} (commonly a manually-\n` +
        `  launched dispatch). The service will fall back to a random port until it is stopped.\n`,
    );
  }

  mkdirSync(dirname(SERVICE_PLIST_PATH), { recursive: true });
  await writeFileAtomic(
    SERVICE_PLIST_PATH,
    buildPlist({ cliEntry, nodePath, path, port: opts.port }),
  );

  if (!(await reloadService())) return 1;

  process.stdout.write(
    `  Installed ${SERVICE_PLIST_PATH}\n` +
      `  Loaded. Dispatch will run at login and restart on crash.\n` +
      `  Expected at: http://127.0.0.1:${port}\n`,
  );
  return 0;
}

/** Diagnostic status, always exit 0. Reporting "not installed" or "not loaded" is a successful answer. */
export async function serviceStatus(): Promise<number> {
  const installed = existsSync(SERVICE_PLIST_PATH);
  process.stdout.write(
    installed ? `  Installed: ${SERVICE_PLIST_PATH}\n` : "  Not installed.\n",
  );
  if (!installed) return 0;

  const uid = process.getuid?.();
  try {
    const { stdout } = await run("launchctl", [
      "print",
      `gui/${uid}/${SERVICE_LABEL}`,
    ]);
    const running = /state = running/.test(stdout);
    process.stdout.write(
      running ? "  Loaded, running\n" : "  Loaded, not running\n",
    );
  } catch {
    process.stdout.write("  Not loaded.\n");
  }
  process.stdout.write(`  Logs: ${SERVICE_LOG_PATH}\n`);
  process.stdout.write(`  Errors: ${SERVICE_ERR_LOG_PATH}\n`);
  return 0;
}

/** Hard-restart the agent through a bootout/bootstrap pair. See docs/adr/service-reload.md. */
export async function restartService(): Promise<number> {
  if (!existsSync(SERVICE_PLIST_PATH)) {
    process.stdout.write(
      "  Service is not installed. Run: dispatch service install\n",
    );
    return 1;
  }

  const healed = await healServicePlist();
  if (healed === "unrepairable") return 1;
  if (!(await reloadService())) return 1;
  process.stdout.write(
    healed === "rewritten"
      ? "  Restarted, service path refreshed.\n"
      : "  Restarted.\n",
  );
  return 0;
}

/**
 * Unload and remove the plist, keeping the logs.
 *
 * @remarks They are diagnostic history. A not-loaded agent and an already-absent plist both count
 * as success, so re-running uninstall never errors.
 */
export async function uninstallService(): Promise<number> {
  const uid = process.getuid?.();
  try {
    await run("launchctl", ["bootout", `gui/${uid}/${SERVICE_LABEL}`]);
  } catch {}

  try {
    rmSync(SERVICE_PLIST_PATH);
    process.stdout.write(`  Removed ${SERVICE_PLIST_PATH}\n`);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    process.stdout.write(
      code === "ENOENT"
        ? "  Service was not installed.\n"
        : `  Could not remove ${SERVICE_PLIST_PATH}: ${code ?? (err as Error).message}\n`,
    );
  }
  process.stdout.write(
    `  Logs kept at ${SERVICE_LOG_PATH} and ${SERVICE_ERR_LOG_PATH}.\n`,
  );
  return 0;
}
