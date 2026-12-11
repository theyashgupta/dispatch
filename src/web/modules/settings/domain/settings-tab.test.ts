import { test } from "node:test";
import assert from "node:assert/strict";
import { SETTINGS_TABS, settingsTabFrom } from "./settings-tab.js";

test("the tab list is the thirteen tabs in rail order", () => {
  assert.deepEqual(SETTINGS_TABS, [
    "connections",
    "board",
    "chats",
    "accounts",
    "playbooks",
    "appearance",
    "notifications",
    "remote",
    "workspaces",
    "archive",
    "about-you",
    "updates",
    "about",
  ]);
});

test("every known tab id resolves to itself", () => {
  for (const tab of SETTINGS_TABS) {
    assert.equal(settingsTabFrom(tab), tab);
  }
});

test("legacy ids resolve to the tab that now holds their controls", () => {
  const cases: [string, string][] = [
    ["filters", "connections"],
    ["playbooks", "playbooks"],
    ["archive", "archive"],
    ["vault", "connections"],
    ["models", "board"],
    ["cleanup", "board"],
    ["terminal", "appearance"],
    ["remote", "remote"],
    ["notifications", "notifications"],
    ["workspaces", "workspaces"],
    ["accounts", "accounts"],
  ];
  for (const [id, expected] of cases) {
    assert.equal(settingsTabFrom(id), expected, id);
  }
});

test("an unknown or missing id falls back to connections", () => {
  for (const id of [
    undefined,
    "",
    "vault-x",
    "Filters",
    "constructor",
    "toString",
    "__proto__",
  ]) {
    assert.equal(settingsTabFrom(id), "connections", String(id));
  }
});
