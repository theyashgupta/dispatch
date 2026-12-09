import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compactChatChrome,
  panelExpanded,
  parseExpandedPreference,
} from "./panel-layout.js";

test("parseExpandedPreference keeps only a stored true", () => {
  assert.equal(parseExpandedPreference(true), true);
  for (const raw of [undefined, null, false, "true", 1, {}]) {
    assert.equal(parseExpandedPreference(raw), false);
  }
});

test("panelExpanded follows the remembered choice on a chat card", () => {
  const base = {
    preference: true,
    chatFocus: true,
    docked: false,
    takeover: false,
  };
  assert.equal(panelExpanded(base), true);
  assert.equal(panelExpanded({ ...base, preference: false }), false);
});

test("panelExpanded ignores the choice where maximize does not show", () => {
  const base = {
    preference: true,
    chatFocus: true,
    docked: false,
    takeover: false,
  };
  assert.equal(panelExpanded({ ...base, chatFocus: false }), false);
  assert.equal(panelExpanded({ ...base, docked: true }), false);
  assert.equal(panelExpanded({ ...base, takeover: true }), false);
});

test("compactChatChrome folds every panel that shows its tabs once it is ready", () => {
  assert.equal(compactChatChrome({ showSessionTabs: true, ready: true }), true);
  assert.equal(
    compactChatChrome({ showSessionTabs: false, ready: true }),
    false,
  );
  assert.equal(
    compactChatChrome({ showSessionTabs: true, ready: false }),
    false,
  );
});
