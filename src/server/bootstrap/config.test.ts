import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, mock, test } from "node:test";
import { DEFAULT_TERMINAL_APPEARANCE } from "../../shared/terminal-appearance.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-config-test-"));
process.env.HOME = home;
process.env.DISPATCH_DIR = path.join(home, ".dispatch");
const configPath = path.join(home, ".dispatch", "config.json");
const { CONFIG_PATH } = await import("../shared/config/index.js");
assert.ok(
  CONFIG_PATH.startsWith(home),
  `CONFIG_PATH ${CONFIG_PATH} escaped the temp HOME; refusing to touch a real config`,
);
const { loadConfig } = await import("./config.js");
const {
  updateClaudeArgs,
  updateCleanupDelayDays,
  updateLastUsedPlaybook,
  updateTerminalAppearance,
} = await import("../shared/config/index.js");

after(() => fs.rmSync(home, { recursive: true, force: true }));

function writeConfig(extra: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(
    configPath,
    JSON.stringify({ sources: { linear: { apiKey: "k" } }, ...extra }),
  );
}

test("absent terminal block resolves to the default", () => {
  writeConfig({});
  assert.deepEqual(loadConfig().terminal, DEFAULT_TERMINAL_APPEARANCE);
});

test("a valid terminal block is honored", () => {
  const custom = { ...DEFAULT_TERMINAL_APPEARANCE, fontSize: 18 };
  writeConfig({ terminal: custom });
  assert.deepEqual(loadConfig().terminal, custom);
});

for (const [name, terminal] of [
  ["a string", "garbage"],
  ["a partial object", { fontSize: 18 }],
  ["a wrong type", { ...DEFAULT_TERMINAL_APPEARANCE, fontSize: "big" }],
] as const) {
  test(`${name} terminal block resolves to the default without throwing`, () => {
    writeConfig({ terminal });
    assert.deepEqual(loadConfig().terminal, DEFAULT_TERMINAL_APPEARANCE);
  });
}

test("updateTerminalAppearance writes only the terminal block, keeps other keys and mode 0600", () => {
  writeConfig({ cleanupDelayDays: 3, port: 4712 });
  const custom = { ...DEFAULT_TERMINAL_APPEARANCE, background: "#223344" };
  updateTerminalAppearance(custom);
  const written = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<
    string,
    unknown
  >;
  assert.deepEqual(written.terminal, custom);
  assert.equal(written.cleanupDelayDays, 3);
  assert.equal(written.port, 4712);
  assert.equal(fs.statSync(configPath).mode & 0o777, 0o600);
  assert.deepEqual(loadConfig().terminal, custom);
});

test("updateTerminalAppearance refuses to write over a malformed config file", () => {
  fs.writeFileSync(configPath, "{not json");
  assert.throws(
    () => updateTerminalAppearance(DEFAULT_TERMINAL_APPEARANCE),
    /not valid JSON/,
  );
  assert.equal(fs.readFileSync(configPath, "utf8"), "{not json");
});

test("the sibling flat-key writers each merge only their own key", () => {
  writeConfig({ terminal: DEFAULT_TERMINAL_APPEARANCE, port: 4712 });
  updateCleanupDelayDays(9);
  updateClaudeArgs("-p qa");
  updateLastUsedPlaybook("smoke");
  const written = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<
    string,
    unknown
  >;
  assert.equal(written.cleanupDelayDays, 9);
  assert.equal(written.claudeArgs, "-p qa");
  assert.equal(written.lastUsedPlaybook, "smoke");
  assert.equal(written.port, 4712);
  assert.deepEqual(written.terminal, DEFAULT_TERMINAL_APPEARANCE);
});

test("loadConfig carries a stored activeClaudeAccountId through to the runtime config", () => {
  writeConfig({
    activeClaudeAccountId: "11111111-1111-4111-8111-111111111111",
  });
  assert.equal(
    loadConfig().activeClaudeAccountId,
    "11111111-1111-4111-8111-111111111111",
  );
});

test("loadConfig leaves the pointer absent when the key is missing, empty, or not a string", () => {
  for (const value of [undefined, "", "   ", 7, null]) {
    writeConfig(value === undefined ? {} : { activeClaudeAccountId: value });
    assert.equal("activeClaudeAccountId" in loadConfig(), false, String(value));
  }
});

test("archiveRetentionDays reads a valid value and falls back to 30 on anything else", () => {
  writeConfig({ archiveRetentionDays: 12 });
  assert.equal(loadConfig().archiveRetentionDays, 12);
  writeConfig({ archiveRetentionDays: 0 });
  assert.equal(loadConfig().archiveRetentionDays, 0);
  for (const bad of [366, -1, 2.5, "12", null]) {
    writeConfig({ archiveRetentionDays: bad });
    assert.equal(loadConfig().archiveRetentionDays, 30, `bad ${String(bad)}`);
  }
  writeConfig({});
  assert.equal(loadConfig().archiveRetentionDays, 30);
});

test("the chat idle minutes and process cap read a value in range and fall back to the defaults", () => {
  writeConfig({ chatIdleStopMinutes: 240, chatProcessCap: 1 });
  assert.equal(loadConfig().chatIdleStopMinutes, 240);
  assert.equal(loadConfig().chatProcessCap, 1);
  for (const bad of [0, 241, 2.5, "10", null]) {
    writeConfig({ chatIdleStopMinutes: bad, chatProcessCap: bad });
    assert.equal(loadConfig().chatIdleStopMinutes, 10, `idle ${String(bad)}`);
    assert.equal(loadConfig().chatProcessCap, 2, `cap ${String(bad)}`);
  }
  writeConfig({ chatProcessCap: 7 });
  assert.equal(loadConfig().chatProcessCap, 2);
});

test("sources.linear.enabled and pollIntervalMs are read when well formed", () => {
  writeConfig({
    sources: { linear: { apiKey: "k", enabled: false, pollIntervalMs: 15000 } },
  });
  const linear = loadConfig().sources?.linear;
  assert.equal(linear?.enabled, false);
  assert.equal(linear?.pollIntervalMs, 15000);
});

test("a string enabled and a negative interval fall back", () => {
  writeConfig({
    sources: { linear: { apiKey: "k", enabled: "yes", pollIntervalMs: -5 } },
  });
  const linear = loadConfig().sources?.linear;
  assert.equal(linear?.enabled, undefined);
  assert.equal(linear?.pollIntervalMs, undefined);
});

test("a migrated flat key still resolves with no source settings", () => {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify({ linearApiKey: "flat" }));
  const cfg = loadConfig();
  assert.equal(cfg.linearApiKey, "flat");
  assert.equal(cfg.sources?.linear?.enabled, undefined);
  assert.equal(cfg.sources?.linear?.pollIntervalMs, undefined);
});

test("a zero source interval falls back to the global one", () => {
  writeConfig({
    pollIntervalMs: 20000,
    sources: { linear: { apiKey: "k", pollIntervalMs: 0 } },
  });
  const cfg = loadConfig();
  assert.equal(cfg.sources?.linear?.pollIntervalMs, undefined);
  assert.equal(cfg.pollIntervalMs, 20000);
});

test("a non-positive global interval falls back to the default", () => {
  writeConfig({ pollIntervalMs: -5 });
  assert.equal(loadConfig().pollIntervalMs, 60000);
});

test("a malformed sources block falls back on every source field", () => {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify({ sources: "nope" }));
  const cfg = loadConfig();
  assert.equal(cfg.linearApiKey, "");
  assert.equal(cfg.sources?.linear?.enabled, undefined);
  assert.equal(cfg.sources?.linear?.pollIntervalMs, undefined);
});

test("a leftover sources.sentry block loads and is not carried into the config", () => {
  writeConfig({
    sources: {
      linear: { apiKey: "k" },
      sentry: { enabled: true, pollIntervalMs: 60000 },
    },
  });
  const cfg = loadConfig();
  assert.equal(cfg.linearApiKey, "k");
  assert.equal(Object.hasOwn(cfg.sources ?? {}, "sentry"), false);
});

test("a leftover sources.slack block loads and is not carried into the config", () => {
  writeConfig({
    sources: {
      linear: { apiKey: "k" },
      slack: {
        enabled: true,
        pollIntervalMs: 120000,
        channels: [{ id: "C1", name: "eng" }],
        mode: "mcp",
        mcpIntervalMinutes: 30,
      },
    },
  });
  const cfg = loadConfig();
  assert.equal(cfg.linearApiKey, "k");
  assert.equal(Object.hasOwn(cfg.sources ?? {}, "slack"), false);
});

test("a malformed filters block yields the default filters", () => {
  writeConfig({ sources: { linear: { apiKey: "k", filters: ["x"] } } });
  const filters = loadConfig().sources?.linear?.filters;
  assert.deepEqual(filters, {
    assignees: [],
    projects: [],
    teams: [],
    currentCycle: false,
    includeActive: false,
  });
});

test("a filters block keeps only string ids and boolean flags", () => {
  writeConfig({
    sources: {
      linear: {
        apiKey: "k",
        filters: {
          assignees: ["a1", 7],
          teams: "t",
          currentCycle: "yes",
          includeActive: true,
        },
      },
    },
  });
  const filters = loadConfig().sources?.linear?.filters;
  assert.deepEqual(filters, {
    assignees: ["a1"],
    projects: [],
    teams: [],
    currentCycle: false,
    includeActive: true,
  });
});

test("a sources.meeting block loads enabled and the window", () => {
  writeConfig({
    sources: {
      linear: { apiKey: "k" },
      meeting: { enabled: true, windowHours: 168 },
    },
  });
  assert.deepEqual(loadConfig().sources?.meeting, {
    enabled: true,
    windowHours: 168,
  });
});

test("a bad enabled and an unlisted window are ignored, the window defaults to 48", () => {
  for (const meeting of [
    { enabled: "yes", windowHours: 50 },
    { windowHours: "168" },
    null,
  ]) {
    writeConfig({ sources: { linear: { apiKey: "k" }, meeting } });
    assert.deepEqual(loadConfig().sources?.meeting, { windowHours: 48 });
  }
  writeConfig({});
  assert.deepEqual(loadConfig().sources?.meeting, { windowHours: 48 });
});

test("an empty sources.meeting block reads as not set and stays on disk", () => {
  writeConfig({ sources: { linear: { apiKey: "k" }, meeting: {} } });
  const before = fs.readFileSync(configPath, "utf8");
  assert.deepEqual(loadConfig().sources?.meeting, { windowHours: 48 });
  assert.equal(fs.readFileSync(configPath, "utf8"), before);
});

test("the flat key migration keeps sources.meeting on disk", () => {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      linearApiKey: "flat",
      sources: { meeting: { enabled: true, windowHours: 72 } },
    }),
  );
  const config = loadConfig();
  assert.deepEqual(config.sources?.meeting, { enabled: true, windowHours: 72 });
  const onDisk = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
    sources: Record<string, Record<string, unknown>>;
  };
  assert.deepEqual(onDisk.sources.meeting, { enabled: true, windowHours: 72 });
  assert.equal(onDisk.sources.linear.apiKey, "flat");
});

test("a sources.calendar block loads enabled, the interval, the mode and the titles", () => {
  writeConfig({
    sources: {
      linear: { apiKey: "k" },
      calendar: {
        enabled: true,
        pollIntervalMs: 120_000,
        mode: "ical",
        calendars: ["Work", "Home"],
      },
    },
  });
  assert.deepEqual(loadConfig().sources?.calendar, {
    enabled: true,
    pollIntervalMs: 120_000,
    mode: "ical",
    calendars: ["Work", "Home"],
  });
});

test("a calendar block reads tolerantly: unknown mode is macos, bad titles drop, at most 50 stay", () => {
  const titles = [
    "Work",
    42,
    "",
    "x".repeat(201),
    ...Array.from({ length: 60 }, (_, i) => `Cal ${i}`),
  ];
  writeConfig({
    sources: {
      linear: { apiKey: "k" },
      calendar: {
        enabled: "yes",
        pollIntervalMs: -5,
        mode: "outlook",
        calendars: titles,
      },
    },
  });
  const calendar = loadConfig().sources?.calendar;
  assert.equal(calendar?.enabled, undefined);
  assert.equal(calendar?.pollIntervalMs, undefined);
  assert.equal(calendar?.mode, "macos");
  assert.equal(calendar?.calendars?.length, 50);
  assert.equal(calendar?.calendars?.[0], "Work");
  writeConfig({});
  assert.deepEqual(loadConfig().sources?.calendar, { mode: "macos" });
});

test("a stored hysteresis at or above the stored threshold is clamped to one below it", () => {
  writeConfig({
    claudeAccounts: { thresholdPercent: 50, hysteresisPercent: 50 },
  });
  assert.deepEqual(loadConfig().claudeAccounts, {
    thresholdPercent: 50,
    hysteresisPercent: 49,
  });
  writeConfig({
    claudeAccounts: { thresholdPercent: 60, hysteresisPercent: 49 },
  });
  assert.deepEqual(loadConfig().claudeAccounts, {
    thresholdPercent: 60,
    hysteresisPercent: 49,
  });
});

test("claudeAccounts settings out of range are clamped to the route bounds at load (F12)", () => {
  writeConfig({
    claudeAccounts: { thresholdPercent: 0, minDwellMinutes: -5 },
  });
  assert.deepEqual(loadConfig().claudeAccounts, {
    thresholdPercent: 50,
    minDwellMinutes: 0,
  });
  writeConfig({
    claudeAccounts: { thresholdPercent: 150, minDwellMinutes: 1000 },
  });
  assert.deepEqual(loadConfig().claudeAccounts, {
    thresholdPercent: 100,
    minDwellMinutes: 240,
  });
});

test("an absent crossSessionInbound resolves to accept", () => {
  writeConfig({});
  assert.equal(loadConfig().crossSessionInbound, "accept");
});

test("a valid crossSessionInbound is kept", () => {
  writeConfig({ crossSessionInbound: "hold" });
  assert.equal(loadConfig().crossSessionInbound, "hold");
});

test("an unknown crossSessionInbound resolves to accept with one warning", () => {
  writeConfig({ crossSessionInbound: "bogus" });
  const warn = mock.method(console, "warn", () => undefined);
  try {
    assert.equal(loadConfig().crossSessionInbound, "accept");
    const calls = warn.mock.calls.filter((c) =>
      String(c.arguments[0]).includes("crossSessionInbound"),
    );
    assert.equal(calls.length, 1);
  } finally {
    warn.mock.restore();
  }
});

test("claudeAccounts hysteresisPercent is clamped at load and a missing key resolves to the default", () => {
  writeConfig({ claudeAccounts: { hysteresisPercent: 99 } });
  assert.deepEqual(loadConfig().claudeAccounts, { hysteresisPercent: 50 });
  writeConfig({ claudeAccounts: { hysteresisPercent: -3 } });
  assert.deepEqual(loadConfig().claudeAccounts, { hysteresisPercent: 0 });
  writeConfig({ claudeAccounts: { thresholdPercent: 90 } });
  assert.equal(loadConfig().claudeAccounts?.hysteresisPercent, undefined);
});

test("an absent usageThresholds block is left out", () => {
  writeConfig({});
  assert.equal("usageThresholds" in loadConfig(), false);
});

test("a valid usageThresholds block is kept", () => {
  const usageThresholds = {
    warningPercent: 60,
    criticalPercent: 80,
    limitPercent: { session: 100, weekly_all: 85, weekly_scoped: 90 },
  };
  writeConfig({ usageThresholds });
  assert.deepEqual(loadConfig().usageThresholds, usageThresholds);
});

test("an invalid usageThresholds block is left out with one warning", () => {
  writeConfig({
    usageThresholds: {
      warningPercent: 90,
      criticalPercent: 80,
      limitPercent: { session: 100, weekly_all: 100, weekly_scoped: 100 },
    },
  });
  const warn = mock.method(console, "warn", () => undefined);
  try {
    assert.equal("usageThresholds" in loadConfig(), false);
    const calls = warn.mock.calls.filter((c) =>
      String(c.arguments[0]).includes("usageThresholds"),
    );
    assert.equal(calls.length, 1);
  } finally {
    warn.mock.restore();
  }
});

test("automatic installs require explicit opt in", (t) => {
  const warning = t.mock.method(console, "warn", () => {});
  for (const updateMode of [undefined, "unexpected", "off", "idle"]) {
    writeConfig({ updateMode });
    assert.equal(
      loadConfig().updateMode,
      updateMode === "idle" || updateMode === "off" ? updateMode : "tell",
    );
  }
  assert.equal(
    warning.mock.calls.filter((c) =>
      String(c.arguments[0]).includes("updateMode"),
    ).length,
    1,
  );
});

test("only the explicit tool server switch enables chat tools", async () => {
  const { readToolServerEnabled } = await import("./config.js");
  assert.equal(readToolServerEnabled({}), false);
  for (const value of ["0", "true", " 1", "1 ", ""])
    assert.equal(readToolServerEnabled({ DISPATCH_TOOL_SERVER: value }), false);
  assert.equal(readToolServerEnabled({ DISPATCH_TOOL_SERVER: "1" }), true);
});
