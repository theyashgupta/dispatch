import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClaudeAccountSummary } from "../../../../shared/types.js";
import {
  DEFAULT_USAGE_THRESHOLDS,
  type UsageThresholds,
} from "../../../../shared/usage-thresholds.js";
import { AccountRow } from "./AccountRow.js";

const NOW = 1_700_000_000_000;

function textOf(html: string): string {
  let text = "";
  let inTag = false;
  for (const char of html) {
    if (char === "<") inTag = true;
    else if (char === ">") inTag = false;
    else if (!inTag) text += char;
  }
  return text;
}

function account(
  extra: Partial<ClaudeAccountSummary> = {},
): ClaudeAccountSummary {
  return {
    id: "acct-1",
    displayName: "de***@example.com",
    orgName: "Example Org",
    subscriptionType: "max",
    isDefault: false,
    usage: { status: "unavailable", windows: [], fetchedAt: null },
    position: 0,
    state: "available",
    buckets: [],
    limitedUntil: null,
    inUse: false,
    ...extra,
  };
}

function render(
  extra: Partial<ClaudeAccountSummary> = {},
  active = false,
  thresholds: UsageThresholds = DEFAULT_USAGE_THRESHOLDS,
  email?: string,
): string {
  return renderToStaticMarkup(
    createElement(AccountRow, {
      account: account(extra),
      active,
      now: NOW,
      thresholds,
      reloginDisabled: false,
      onSwitch: () => {},
      onRelogin: () => {},
      onRemove: () => {},
      onRemoveDuplicate: () => {},
      email,
      onLabel: () => {},
    }),
  );
}

void test("a row shows the display name, the full email under it and a label field", () => {
  const html = render(
    { displayName: "Work", label: "Work" },
    false,
    DEFAULT_USAGE_THRESHOLDS,
    "dev@example.com",
  );
  assert.match(textOf(html), /Work/);
  assert.match(html, /data-testid="account-email"[^>]*>dev@example\.com</);
  assert.match(html, /aria-label="Label for Work"/);
  assert.match(html, /maxLength="64"/);
  assert.match(html, /value="Work"/);
});

void test("a label with markup renders as text", () => {
  const html = render({
    displayName: "<b>x</b>",
    label: "<b>x</b>",
  });
  assert.equal(html.includes("<b>x</b>"), false);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
});

void test("the home Default row has no label field, a managed Default row has one", () => {
  assert.doesNotMatch(
    render({ id: "default", displayName: "Default", isDefault: true }),
    /Label for/,
  );
  assert.match(
    render({ displayName: "Default", isDefault: true, managedDefault: true }),
    /Label for Default/,
  );
});

for (const [state, badge] of [
  ["needs-login", "Logged out"],
  ["login-expired", "Logged out"],
] as const) {
  void test(`a ${state} row offers one login action`, () => {
    const html = render({ state });
    assert.match(html, new RegExp(`data-slot="badge"[^>]*>${badge}<`));
    assert.equal(html.match(/>Log in again<\/button>/g)?.length, 1);
    assert.doesNotMatch(html, /Re-login/);
    assert.match(html, /data-variant="primary"[^>]*>Log in again/);
    assert.match(html, /data-variant="ghost"[^>]*>Remove/);
    assert.match(html, /disabled=""[^>]*>Switch/);
    assert.match(
      html,
      /aria-describedby="([^"]+)".*id="\1"|id="([^"]+)".*aria-describedby="\2"/,
    );
    assert.match(textOf(html), /Logged out, log in again/);
  });
}

void test("a lost active account retains the disabled switch with its recovery action", () => {
  const html = render({ state: "needs-login" }, true);
  assert.match(html, /disabled=""[^>]*>Switch/);
  assert.match(html, />Log in again</);
});

void test("a past login expiry has the same recovery action", () => {
  const html = render({
    usage: {
      ...account().usage,
      loginExpiresAt: new Date(NOW - 1).toISOString(),
    },
  });
  assert.match(html, /data-variant="primary"[^>]*>Log in again/);
  assert.match(html, /disabled=""[^>]*>Switch/);
});
for (const renewal of ["running", "stuck"] as const) {
  void test(`a ${renewal} renewal replaces stale login warnings`, () => {
    const html = render({ state: "login-expired", renewal });
    assert.doesNotMatch(html, /Logged out|Log in again|Re-login/);
    assert.match(
      html,
      renewal === "running"
        ? /Renewing the login/
        : /login renewal does not respond/,
    );
  });
}

for (const state of [
  "available",
  "near-limit",
  "limited",
  "unknown",
] as const) {
  void test(`a ${state} row keeps Re-login without a warning badge`, () => {
    const html = render({ state });
    assert.match(html, />Re-login<\/button>/);
    assert.doesNotMatch(html, /data-slot="badge"|Log in again/);
  });
}

void test("a shadowed-by-home row shows the duplicate notice and no Switch or Re-login", () => {
  const html = render({ state: "shadowed-by-home" });
  const text = textOf(html);
  assert.match(text, /Same login as Default/);
  assert.match(text, /Remove duplicate/);
  assert.doesNotMatch(text, /Switch/);
  assert.doesNotMatch(text, /Re-login/);
  assert.doesNotMatch(html, /aria-label="Switch to/);
});

void test("a managed default row names the Dispatch login", () => {
  const text = textOf(render({ isDefault: true, managedDefault: true }));
  assert.match(text, /Default \(Dispatch login\)/);
});

void test("an available, non-active row shows no login warnings", () => {
  const text = textOf(render({ state: "available" }));
  assert.doesNotMatch(text, /Logged out/);
  assert.doesNotMatch(text, /Same login as Default/);
});

void test("an active row shows no Active badge and no Switch button", () => {
  const html = render({}, true);
  const text = textOf(html);
  assert.doesNotMatch(text, /Active/);
  assert.doesNotMatch(text, /Switch/);
  assert.doesNotMatch(html, /aria-label="Switch to/);
});

void test("the usage dot takes its tone from the thresholds", () => {
  const usage: ClaudeAccountSummary["usage"] = {
    status: "ok",
    fetchedAt: null,
    windows: [
      {
        kind: "session",
        label: "Session",
        percent: 65,
        resetsAt: null,
        isActive: true,
        periodStart: null,
        periodEnd: null,
      },
    ],
  };
  const custom = {
    ...DEFAULT_USAGE_THRESHOLDS,
    warningPercent: 60,
    criticalPercent: 80,
  };
  assert.match(render({ usage }), /data-tone="ok"/);
  assert.match(render({ usage }, false, custom), /data-tone="stale"/);
});
